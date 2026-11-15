import type { NextFunction, Request, Response } from 'express';
import multer, { type StorageEngine } from 'multer';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 2 * MAX_FILE_BYTES;
const MAX_RENDER_REQUESTS = 2;
let activeRenders = 0;
const submissions = new Set<unknown>();

function releaseOnCompletion(req: Request, res: Response, release: () => void): () => void {
  let released = false;
  const done = () => {
    if (released) return;
    released = true;
    release();
  };
  res.once('finish', done);
  res.once('close', () => { if (!req.rendering) done(); });
  return done;
}

export function renderWork(req: Request, res: Response, next: NextFunction): void {
  if (activeRenders >= MAX_RENDER_REQUESTS) {
    res.set('Retry-After', '2');
    res.status(429).json({ error: 'Card rendering is busy. Please try again shortly.' });
    return;
  }
  activeRenders++;
  req.releaseRender = releaseOnCompletion(req, res, () => { activeRenders--; });
  next();
}

export function startRender(req: Request, res: Response): boolean {
  if (res.destroyed) {
    req.releaseRender?.();
    req.releaseSubmission?.();
    return false;
  }
  req.rendering = true;
  return true;
}

export function finishRender(req: Request): void {
  req.rendering = false;
  if (req.res?.destroyed) {
    req.releaseRender?.();
    req.releaseSubmission?.();
  }
}

export function singleSubmission(req: Request, res: Response, next: NextFunction): void {
  const key = req.sessionID || req.session;
  if (submissions.has(key)) {
    res.status(409).send('A card submission is already in progress. Please wait for it to finish.');
    return;
  }
  submissions.add(key);
  req.releaseSubmission = releaseOnCompletion(req, res, () => submissions.delete(key));
  next();
}

// Count bytes across all accepted files, before adding each chunk to memory.
export const uploadStorage: StorageEngine = {
  _handleFile(req, file, callback) {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    file.stream.on('data', (chunk: Buffer) => {
      if (failed) return;
      req.uploadBytes = (req.uploadBytes || 0) + chunk.length;
      if (req.uploadBytes > MAX_UPLOAD_BYTES) {
        failed = true;
        chunks.length = 0;
        const error = new multer.MulterError('LIMIT_FILE_SIZE', file.fieldname);
        // a code of our own, so the routes can tell this limit from multer's per-file one
        (error as { code: string }).code = 'LIMIT_UPLOAD_BYTES';
        error.message = 'Combined uploads must be under 20 MB.';
        callback(error);
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    });
    file.stream.once('error', (error: Error) => {
      if (!failed) {
        failed = true;
        callback(error);
      }
    });
    file.stream.once('end', () => {
      if (!failed) callback(null, { buffer: Buffer.concat(chunks), size });
    });
  },
  _removeFile(_req, file, callback) {
    delete (file as Partial<Express.Multer.File>).buffer;
    callback(null);
  }
};
