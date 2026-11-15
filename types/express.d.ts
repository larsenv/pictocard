// Fields PictoCard adds to Express requests and to the session.

import 'express-session';

declare global {
  namespace Express {
    interface Request {
      /** Set while a card is being drawn (lib/renderWork.ts). */
      rendering?: boolean;
      /** Frees this request's render slot. */
      releaseRender?: () => void;
      /** Frees this session's single-submission lock. */
      releaseSubmission?: () => void;
      /** Bytes of every file accepted so far in this upload. */
      uploadBytes?: number;
      /** Pictures and Miis from a submitted form, Base64, kept for the next attempt. */
      draftAssets?: DraftAssets;
    }
  }

  interface DraftAssets {
    originalImage?: string;
    wiiImage?: string;
    wiiMiiData?: string;
    miiData?: string | null;
  }

  /** Wii mail waiting for verification and sending. */
  interface PendingWiiMail {
    /** 74-byte Mii, Base64 */
    mii: string | null;
    attach: 'image' | 'card' | 'none';
    /** baseline JPEG attachment, Base64 */
    jpeg: string | null;
    letterhead: string;
  }

  /**
   * The card being written, previewed, verified and sent. A form that failed
   * validation keeps only the draft fields; a finished card adds the rest.
   */
  interface PendingCard {
    cardId?: string;
    senderEmail?: string | null;
    senderWii?: string | null;
    senderName?: string;
    senderDiscord?: string | null;
    senderDiscordUserId?: string | null;
    verifyViaDiscord?: boolean;
    recipientEmail?: string | null;
    recipientDiscord?: string | null;
    recipientWii?: string | null;
    cardText?: string;
    cardType?: 'card' | 'doodle';
    fontFamily?: string;
    textColor?: string;
    cardBackground?: 'light' | 'dark';
    miiData?: string | null;
    miiExpression?: string;
    originalImage?: string | null;
    generatedCard?: string;
    wiiTab?: boolean;
    wiiAttach?: string;
    wiiCardText?: string;
    letterhead?: string;
    wiiMiiData?: string | null;
    wiiImage?: string | null;
    wii?: PendingWiiMail;
    wiiDelivery?: 'sending' | 'uncertain' | 'rejected';
    code?: string | null;
    codeExpiry?: number;
    codeAttempts?: number;
    codeVerified?: boolean;
    skipVerify?: boolean;
  }

  interface DiscordUser {
    id: string;
    username: string;
    displayName: string;
  }

  interface OptoutPending {
    method: 'email' | 'wii';
    target: string;
    action: 'optout' | 'optin';
    code: string;
    expires: number;
    attempts: number;
  }
}

declare module 'express-session' {
  interface SessionData {
    csrfToken: string;
    pending: PendingCard;
    formError: string;
    previewSendError: string;
    discordUser: DiscordUser;
    optoutPending: OptoutPending;
  }
}
