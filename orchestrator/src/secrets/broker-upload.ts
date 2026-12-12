import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { z } from 'zod';
import { sniffMedia } from '../chat-media.js';
import { MissionUploadError, readMissionUpload, type MissionUploadScope } from '../host/mission-upload.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 16;
const filePath = z.string().min(1).max(4096);
const partName = z.string().min(1).max(128).regex(/^[^\x00-\x1F\x7F]+$/);
const contentType = z.string().max(127).regex(/^[\w.+-]+\/[\w.+-]+$/);

export const brokerMultipartSchema = z.object({
  fields: z.record(partName, z.string()).optional(),
  files: z.record(partName, z.union([
    filePath,
    z.object({ path: filePath, contentType }).strict(),
  ])).refine((files) => {
    const count = Object.keys(files).length;
    return count > 0 && count <= MAX_FILES;
  }),
}).strict();

export type BrokerMultipart = z.infer<typeof brokerMultipartSchema>;
type UploadFile = { name: string; size: number; sha256: string };

function isFileReference(value: unknown): value is { $file_base64: unknown } {
  return value !== null && typeof value === 'object'
    && Object.hasOwn(value, '$file_base64') && Object.keys(value).length === 1;
}

/** Match only the single-property marker so ordinary JSON objects survive.
 *  Use an explicit stack for untrusted nesting in the HTTP request. */
function fileReferences(body: unknown): { marker: object; path: string }[] {
  const refs: { marker: object; path: string }[] = [];
  const pending = [body];
  while (pending.length) {
    const value = pending.pop();
    if (isFileReference(value)) {
      const path = filePath.safeParse(value.$file_base64);
      if (!path.success) throw new MissionUploadError('bad-request', '$file_base64 must name a local file');
      if (refs.length === MAX_FILES) throw new MissionUploadError('bad-request', 'upload at most 16 files per call');
      refs.push({ marker: value, path: path.data });
    } else if (value !== null && typeof value === 'object') {
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  return refs;
}

export async function prepareBrokerUpload(
  request: { body?: unknown; multipart?: BrokerMultipart },
  method: string,
  getScope: () => MissionUploadScope | null,
): Promise<{ payload: FormData | string; files: UploadFile[] } | null> {
  const { body, multipart } = request;
  const refs = multipart ? [] : fileReferences(body);
  if (!multipart && refs.length === 0) return null;
  if (multipart && body !== undefined) throw new MissionUploadError('bad-request', 'pass either body or multipart');
  if (method === 'GET' || method === 'HEAD') throw new MissionUploadError('bad-request', 'file uploads require a method with a request body');
  const scope = getScope();
  if (!scope) throw new MissionUploadError('file-denied', 'file uploads require a running local mission and its mission token');

  const files: UploadFile[] = [];
  let remaining = MAX_FILE_BYTES;
  const read = async (path: string) => {
    const bytes = await readMissionUpload(scope, path, remaining);
    const name = basename(path);
    files.push({ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    remaining -= bytes.length;
    return { bytes, name };
  };

  if (multipart) {
    const payload = new FormData();
    for (const [field, value] of Object.entries(multipart.fields ?? {})) payload.append(field, value);
    for (const [field, entry] of Object.entries(multipart.files)) {
      const { bytes, name } = await read(typeof entry === 'string' ? entry : entry.path);
      const type = typeof entry !== 'string' ? entry.contentType : sniffMedia(bytes)?.mime ?? 'application/octet-stream';
      payload.append(field, new Blob([bytes], { type }), name);
    }
    return { payload, files };
  }

  const replacements = new Map<object, string>();
  for (const { marker, path } of refs) replacements.set(marker, (await read(path)).bytes.toString('base64'));
  const payload = JSON.stringify(body, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && replacements.has(value) ? replacements.get(value) : value);
  return { payload, files };
}
