import { createCanvas, loadImage } from 'canvas';
import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import config from './config.ts';
import { isEmailAddress } from './emailAddress.ts';
import { compressToBaselineJpeg } from './jpeg.ts';

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: {
        user: config.smtp.auth.user,
        pass: config.smtp.auth.pass
      }
    });
  }
  return transporter;
}

// mozjpeg quality for email attachments: 80 keeps file size small while staying sharp
const EMAIL_JPEG_QUALITY = 80;

/**
 * Resize an image buffer to a given scale factor.
 * Returns a JPEG buffer for smaller file size.
 * @param buffer - Input image buffer
 * @param scale  - Scale factor (0 < scale <= 1)
 */
async function resizeImage(buffer: Buffer, scale: number): Promise<Buffer> {
  const img = await loadImage(buffer);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return compressToBaselineJpeg(canvas.toBuffer('image/png'), EMAIL_JPEG_QUALITY);
}

export const prepareCardAttachment = (buffer: Buffer): Promise<Buffer> => resizeImage(buffer, 0.5);

/**
 * Send a 6-digit verification code to the sender's email address.
 * @param email - Recipient address
 * @param code  - 6-digit code
 * @param senderName - Display name used in greeting
 */
export async function sendVerificationCode(email: string, code: string, senderName?: string): Promise<void> {
  const displayName = senderName || 'there';
  const html = `
    <div style="background:#1A1A1E;color:#DCDCDF;font-family:'rodin',Helvetica,sans-serif;padding:40px;border-radius:8px;max-width:480px;margin:auto;">
      <h2 style="color:#5865f2;margin-top:0;">PictoCard Verification</h2>
      <p>Hi ${escapeHtml(displayName)},</p>
      <p>Use the code below to verify your email and send your card. It expires in <strong>10 minutes</strong>.</p>
      <div style="background:#222327;border-radius:6px;padding:20px;text-align:center;font-size:36px;letter-spacing:12px;font-weight:bold;color:#5865f2;margin:24px 0;">
        ${escapeHtml(code)}
      </div>
      <p style="color:#6C6D76;font-size:13px;">If you did not request this, you can safely ignore this email.</p>
    </div>
  `;

  await getTransporter().sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to: email,
    subject: `${code} is your PictoCard verification code`,
    html
  });
}

/**
 * Send the finished greeting card to a recipient.
 * Plain-text body + JPEG attachment (50% scale) for maximum compatibility (including Wii via WiiLink).
 * @param recipientEmail   - Destination address
 * @param senderName       - Who the card is from
 * @param message          - Optional short message in the email body
 * @param cardImageBuffer  - PNG image buffer (full size)
 * @param senderEmail      - Sender's email address for Reply-To header
 */
export async function sendCard(
  recipientEmail: string,
  senderName: string | null | undefined,
  message: string | null | undefined,
  cardImageBuffer: Buffer,
  senderEmail?: string | null
): Promise<void> {
  // Strip header injection chars (CR, LF, tab) from senderName used in subject
  const displaySender = (senderName || '').replace(/[\r\n\t]/g, ' ').trim() || 'Someone';

  const bodyLines = [`${displaySender} sent you a PictoCard!`, ''];
  if (message && message.trim()) {
    bodyLines.push(message.trim(), '');
  }
  bodyLines.push('---', `Sent via PictoCard (${config.domain}).`, '', '');
  const text = bodyLines.join('\n');

  // Shrink the image to 50% for email delivery
  const attachmentBuffer = await prepareCardAttachment(cardImageBuffer);

  const mailOptions: SendMailOptions = {
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to: recipientEmail,
    subject: `${displaySender} sent you a PictoCard!`,
    text,
    attachments: [
      {
        filename: 'pictocard.jpg',
        content: attachmentBuffer
      }
    ]
  };

  // Set Reply-To to the sender's email so replies go to them, not the service address
  if (isEmailAddress(senderEmail?.trim())) {
    mailOptions.replyTo = senderEmail!.trim();
  }

  await getTransporter().sendMail(mailOptions);
}

/**
 * Send a delivery confirmation to the card sender, with the card image attached.
 * @param senderEmail      - Sender's email address
 * @param senderName       - Sender's display name
 * @param recipientEmail   - Recipient address (shown in confirmation)
 * @param cardImageBuffer  - Optional card PNG buffer to attach
 */
export async function sendCardConfirmation(
  senderEmail: string,
  senderName: string | null | undefined,
  recipientEmail: string | null | undefined,
  cardImageBuffer?: Buffer | null
): Promise<void> {
  const displaySender = (senderName || '').replace(/[\r\n\t]/g, ' ').trim() || 'there';
  const safeRecipient = (recipientEmail || '').replace(/[\r\n\t]/g, ' ').trim();

  const text = [
    `Hi ${displaySender},`,
    '',
    `Your PictoCard has been delivered to ${safeRecipient}.`,
    '',
    '---',
    `Sent via PictoCard (${config.domain}).`,
    '',
    ''
  ].join('\n');

  const mailOptions: SendMailOptions = {
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to: senderEmail,
    subject: 'Your PictoCard has been sent!',
    text
  };

  if (cardImageBuffer) {
    const attachmentBuffer = await prepareCardAttachment(cardImageBuffer);
    mailOptions.attachments = [{ filename: 'pictocard.jpg', content: attachmentBuffer }];
  }

  await getTransporter().sendMail(mailOptions);
}

/**
 * Send an opt-out or opt-in verification code to an email address.
 * @param email  - The address to verify
 * @param code   - 6-digit code
 * @param action - Which action is being confirmed
 */
export async function sendOptoutVerificationCode(email: string, code: string, action: 'optout' | 'optin'): Promise<void> {
  const actionLabel = action === 'optin' ? 'opt back in to' : 'opt out of';
  const text = [
    `Your verification code to ${actionLabel} PictoCard is: ${code}`,
    '',
    'This code expires in 10 minutes.',
    '',
    'If you did not request this, you can safely ignore this email.',
    '',
    '---',
    `PictoCard (${config.domain})`
  ].join('\n');

  await getTransporter().sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to: email,
    subject: `${code} is your PictoCard verification code`,
    text
  });
}

/**
 * Send an opt-out confirmation to the address that was just opted out.
 * @param email - The address that opted out
 */
export async function sendOptoutConfirmation(email: string): Promise<void> {
  const safeEmail = (email || '').replace(/[\r\n\t]/g, ' ').trim();

  const text = [
    `You have been opted out of PictoCard.`,
    '',
    `The address ${safeEmail} will no longer receive PictoCards.`,
    '',
    `---`,
    `PictoCard (${config.domain})`
  ].join('\n');

  await getTransporter().sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to: safeEmail,
    subject: 'You have been opted out of PictoCard',
    text
  });
}

function escapeHtml(str: unknown): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
