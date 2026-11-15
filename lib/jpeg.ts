import sharp, { type JpegOptions, type Sharp } from 'sharp';

// mozjpeg-tuned, but strictly baseline (sequential) so the Wii can decode it.
// optimiseScans would force progressive output, so it stays off; Huffman table
// optimisation, trellis quantisation and deringing still shrink the file.
const BASELINE_OPTIONS: JpegOptions = {
  progressive: false,
  chromaSubsampling: '4:2:0',
  optimiseScans: false,
  optimiseCoding: true,
  trellisQuantisation: true,
  overshootDeringing: true,
  quantisationTable: 3
};

/**
 * Encode a sharp pipeline as the smallest practical baseline JPEG.
 * Metadata (EXIF, ICC, XMP) is dropped: sharp strips it unless withMetadata is used.
 * @param quality 1-100
 */
export function encodeBaselineJpeg(pipeline: Sharp, quality: number): Promise<Buffer> {
  return pipeline.jpeg({ ...BASELINE_OPTIONS, quality }).toBuffer();
}

/**
 * Re-encode any image buffer as a compact baseline JPEG, flattened onto white
 * with EXIF orientation applied.
 */
export function compressToBaselineJpeg(input: Buffer, quality = 80): Promise<Buffer> {
  return encodeBaselineJpeg(sharp(input).rotate().flatten({ background: '#ffffff' }), quality);
}
