import assert from 'node:assert/strict';
import test from 'node:test';
import type { PendingImage } from '@/components/chat/chat-types';
import type { PendingFile } from './attachments';

async function harness() {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const globals = globalThis as Record<string, unknown>;
  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { draftKey } = await import('./composer-draft');
  const { useComposerFiles, useComposerImages, resetComposerAttachmentsForTests } = await import('./composer-attachments');
  resetComposerAttachmentsForTests();

  let current: {
    images: PendingImage[];
    setImages: (update: PendingImage[] | ((s: PendingImage[]) => PendingImage[])) => void;
    files: PendingFile[];
    setFiles: (update: PendingFile[] | ((s: PendingFile[]) => PendingFile[])) => void;
  } | null = null;
  function Probe({ id, mission }: { id: string; mission?: string }) {
    const [images, setImages] = useComposerImages(draftKey(id, mission));
    const [files, setFiles] = useComposerFiles(draftKey(id, mission));
    current = { images, setImages, files, setFiles };
    return null;
  }
  const root = createRoot(document.getElementById('root')!);
  // A key per conversation, as `ChatClient` is mounted: switching remounts.
  const mount = (id: string, mission?: string) => React.act(async () => {
    root.render(React.createElement(Probe, { id, mission, key: `${id}:${mission ?? ''}` }));
  });
  // Same instance, new conversation: a mission bound under a mounted chat.
  const rebind = (id: string, mission?: string) => React.act(async () => {
    root.render(React.createElement(Probe, { id, mission, key: 'bound' }));
  });
  const act = (fn: () => void) => React.act(async () => { fn(); });
  return { mount, rebind, act, current: () => current!, root, React };
}

const image = (id: string): PendingImage => ({
  id, mediaType: 'image/png', base64: 'AAAA', previewUrl: `blob:http://localhost/${id}`, size: 3,
});
const file = (id: string): PendingFile => ({
  id, kind: 'file', name: `${id}.pdf`, mediaType: 'application/pdf', base64: 'AAAA', size: 3,
});

test('attachments not sent yet come back when the user returns to the conversation', async () => {
  const h = await harness();
  try {
    await h.mount('alice', 'm1');
    await h.act(() => h.current().setImages((s) => [...s, image('i1')]));
    await h.act(() => h.current().setFiles((s) => [...s, file('f1')]));

    await h.mount('bob', 'm2');
    assert.deepEqual(h.current().images, []);
    assert.deepEqual(h.current().files, []);

    await h.mount('alice', 'm1');
    assert.deepEqual(h.current().images.map((i) => i.id), ['i1']);
    assert.deepEqual(h.current().files.map((f) => f.id), ['f1']);
  } finally {
    await h.React.act(async () => { h.root.unmount(); });
  }
});

test('each conversation keeps its own attachments', async () => {
  const h = await harness();
  try {
    await h.mount('alice', 'm1');
    await h.act(() => h.current().setImages([image('a')]));
    await h.mount('alice', 'm2');
    await h.act(() => h.current().setImages([image('b')]));

    await h.mount('alice', 'm1');
    assert.deepEqual(h.current().images.map((i) => i.id), ['a']);
    await h.mount('alice', 'm2');
    assert.deepEqual(h.current().images.map((i) => i.id), ['b']);
  } finally {
    await h.React.act(async () => { h.root.unmount(); });
  }
});

test('sending empties the kept attachments', async () => {
  const h = await harness();
  try {
    await h.mount('alice', 'm1');
    await h.act(() => h.current().setImages([image('i1')]));
    await h.act(() => h.current().setFiles([file('f1')]));
    // What `send` does once the turn is out.
    await h.act(() => { h.current().setImages([]); h.current().setFiles([]); });

    await h.mount('bob');
    await h.mount('alice', 'm1');
    assert.deepEqual(h.current().images, []);
    assert.deepEqual(h.current().files, []);
  } finally {
    await h.React.act(async () => { h.root.unmount(); });
  }
});

test('successive updates in one tick all land, and a mission bound under the chat shows its own', async () => {
  const h = await harness();
  try {
    await h.rebind('alice', 'm1');
    await h.act(() => {
      h.current().setFiles((s) => [...s, file('f1')]);
      h.current().setFiles((s) => [...s, file('f2')]);
    });
    assert.deepEqual(h.current().files.map((f) => f.id), ['f1', 'f2']);

    await h.rebind('alice', 'm2');
    assert.deepEqual(h.current().files, []);
    await h.rebind('alice', 'm1');
    assert.deepEqual(h.current().files.map((f) => f.id), ['f1', 'f2']);
  } finally {
    await h.React.act(async () => { h.root.unmount(); });
  }
});
