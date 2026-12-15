import { ApiError } from '../api.ts';
import type { StagedFile } from '../../types.ts';

// PUT with XMLHttpRequest: fetch() gives no upload progress. The browser streams the file from disk.
export function sendFile(batch: string, file: File, onProgress: (fraction: number) => void): Promise<StagedFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/uploads/${batch}/${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = {};
      }
      if (xhr.status === 401) location.href = '/login';
      if (xhr.status === 200) resolve(body as StagedFile);
      else reject(new ApiError(xhr.status, body as object));
    };
    xhr.onerror = () => reject(new ApiError(0, { code: 'offline', error: 'offline' }));
    xhr.send(file);
  });
}
