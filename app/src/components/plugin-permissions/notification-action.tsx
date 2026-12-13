'use client';

import { useState } from 'react';
import { useMe } from '@/hooks/use-me';
import { actingUser } from '@/lib/auth';
import { notificationPermissionTarget, type PluginPermissionTarget } from '@/lib/plugin-permission-requests';
import { PluginPermissionReviewButton } from './permission-dialog';

export function PluginPermissionNotificationAction({
  notification, onReview,
}: {
  notification: Parameters<typeof notificationPermissionTarget>[0];
  onReview?: (target: PluginPermissionTarget) => void;
}) {
  const target = notificationPermissionTarget(notification);
  return target ? <Action target={target} onReview={onReview} /> : null;
}

function Action({ target, onReview }: {
  target: PluginPermissionTarget;
  onReview?: (target: PluginPermissionTarget) => void;
}) {
  const admin = actingUser(useMe())?.is_superadmin === true;
  const [resolved, setResolved] = useState(false);
  if (!admin || resolved) return null;
  return (
    <div className="mt-2">
      <PluginPermissionReviewButton target={target} onReview={onReview} onResolved={() => setResolved(true)} />
    </div>
  );
}
