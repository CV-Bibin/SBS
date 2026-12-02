import { useState, useEffect, useRef, useCallback } from 'react';
import { parseTryRatingMhtml } from '../utils/mhtmlParser';

const isMhtmlFile = (name) => {
  const lower = name.toLowerCase();
  return lower.endsWith('.mhtml') || lower.endsWith('.mht');
};

export function useFolderWatcher(onNewTaskParsed) {
  const [dirHandle, setDirHandle] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [isWatching, setIsWatching] = useState(false);
  const [lastFileName, setLastFileName] = useState('');
  const [watchError, setWatchError] = useState('');

  // Track already-processed files by "filename_lastModified_size"
  const processedFilesRef = useRef(new Set());
  const isPollingRef = useRef(false);

  const connectFolder = useCallback(async () => {
    setWatchError('');
    if (!('showDirectoryPicker' in window)) {
      setWatchError('Folder watching requires desktop Chrome or Edge. Use "Load .mhtml" instead.');
      return;
    }

    try {
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      processedFilesRef.current.clear();

      // Snapshot existing files so old files aren't auto-triggered on connect
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' && isMhtmlFile(entry.name)) {
          const file = await entry.getFile();
          processedFilesRef.current.add(`${file.name}_${file.lastModified}_${file.size}`);
        }
      }

      setDirHandle(handle);
      setFolderName(handle.name);
      setIsWatching(true);
    } catch (err) {
      if (err.name !== 'AbortError') {
        setWatchError(`Could not open folder: ${err.message}`);
      }
    }
  }, []);

  const stopWatching = useCallback(() => {
    setIsWatching(false);
    setDirHandle(null);
    setFolderName('');
    setWatchError('');
  }, []);

  // Poll every 1 second for newly saved .mhtml files
  useEffect(() => {
    if (!isWatching || !dirHandle) return;
    let cancelled = false;

    const intervalId = setInterval(async () => {
      if (isPollingRef.current || cancelled) return;
      isPollingRef.current = true;

      try {
        let newestFile = null;

        for await (const entry of dirHandle.values()) {
          if (entry.kind === 'file' && isMhtmlFile(entry.name)) {
            const file = await entry.getFile();
            const key = `${file.name}_${file.lastModified}_${file.size}`;
            // Ignore empty/temp files while Chrome is still starting to write
            if (file.size > 1024 && !processedFilesRef.current.has(key)) {
              if (!newestFile || file.lastModified > newestFile.lastModified) {
                newestFile = file;
              }
            }
          }
        }

        if (newestFile && !cancelled) {
          // Wait briefly and verify size stopped changing so Chrome finishes writing
          const initialSize = newestFile.size;
          await new Promise((r) => setTimeout(r, 250));
          if (cancelled) return;

          const fileHandle = await dirHandle.getFileHandle(newestFile.name);
          const settledFile = await fileHandle.getFile();
          if (settledFile.size !== initialSize) {
            return;
          }

          const settledKey = `${settledFile.name}_${settledFile.lastModified}_${settledFile.size}`;
          processedFilesRef.current.add(settledKey);

          const rawText = await settledFile.text();
          if (cancelled) return;

          const parsedTask = parseTryRatingMhtml(rawText);
          setLastFileName(settledFile.name);
          setWatchError('');
          onNewTaskParsed(parsedTask);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Folder poll error:', err);
          setWatchError(`Failed to read saved .mhtml: ${err.message}`);
        }
      } finally {
        isPollingRef.current = false;
      }
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [isWatching, dirHandle, onNewTaskParsed]);

  return {
    isWatching,
    folderName,
    lastFileName,
    watchError,
    connectFolder,
    stopWatching,
  };
}