import { useEffect, useRef, useState } from 'react';
import type { BookProject } from '../types';
import { isPictureBookBuilding, runPictureBookBuild } from '../services/pictureBookBuild';
import { StorageService } from '../services/storage';

interface Options {
  ownerKey: string | null;
  projects: BookProject[];
  getCurrent: (id: string, ownerKey: string) => BookProject | undefined;
  onUpdate: (project: BookProject, ownerKey: string) => void;
}

export function usePictureBookBuilds({ ownerKey, projects, getCurrent, onUpdate }: Options) {
  const running = useRef(new Set<string>());
  const channels = useRef<{ ownerKey: string; channel: BroadcastChannel } | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    if (!ownerKey || typeof BroadcastChannel !== 'function') return;
    const channel = new BroadcastChannel(`lore:picture-books:${ownerKey}`);
    channels.current = { ownerKey, channel };
    channel.onmessage = async (event: MessageEvent<string>) => {
      const id = event.data;
      if (typeof id !== 'string' || !getCurrent(id, ownerKey)) return;
      try {
        const project = await StorageService.getProject(ownerKey, id);
        if (project) onUpdate(project, ownerKey);
      } catch (error) {
        console.warn('Could not refresh picture-book progress from another tab.', error);
      }
    };
    return () => {
      channels.current = null;
      channel.close();
    };
  }, [ownerKey, getCurrent, onUpdate]);

  useEffect(() => {
    if (!ownerKey || running.current.has(ownerKey)) return;
    const pending = projects.find((project) => isPictureBookBuilding(project.pictureBookBuild));
    if (!pending) return;
    running.current.add(ownerKey);
    setRunningId(pending.id);

    const run = async () => {
      const current = getCurrent(pending.id, ownerKey);
      if (!current || !isPictureBookBuilding(current.pictureBookBuild)) return;
      const stored = await StorageService.getProject(ownerKey, current.id);
      const start = stored && stored.lastModified > current.lastModified ? stored : current;
      if (!isPictureBookBuilding(start.pictureBookBuild)) {
        onUpdate(start, ownerKey);
        return;
      }
      const isActive = () => Boolean(getCurrent(current.id, ownerKey));
      await runPictureBookBuild(start, async (project) => {
        if (!isActive()) return;
        await StorageService.saveProjectCheckpoint(ownerKey, project);
        if (!isActive()) return;
        onUpdate(project, ownerKey);
        if (channels.current?.ownerKey === ownerKey) channels.current.channel.postMessage(project.id);
      }, isActive);
    };

    const execute = async () => {
      try {
        // Another open tab can display progress, but only one tab generates for this account.
        if (navigator.locks) await navigator.locks.request(`lore:picture-generation:${ownerKey}`, run);
        else await run();
      } catch (error) {
        const project = getCurrent(pending.id, ownerKey);
        if (project) {
          console.error('Picture-book checkpoint failed.', error);
          onUpdate({
            ...project,
            lastModified: Math.max(Date.now(), project.lastModified + 1),
            pictureBookBuild: { phase: 'needs-attention', error: 'Progress could not be saved on this device. Retry to continue from the last saved page.' },
          }, ownerKey);
        }
      } finally {
        running.current.delete(ownerKey);
        setRunningId((current) => current === pending.id ? null : current);
      }
    };
    void execute();
  }, [ownerKey, projects, getCurrent, onUpdate, runningId]);

  return runningId;
}
