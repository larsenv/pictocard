// Plain-language landing pages for the searches people actually make. Rendered
// by views/guide.ejs at /<slug>; also listed in the sitemap and the footer.
export interface Guide {
  slug: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  sections: { h: string; p: string }[];
  faq: { q: string; a: string }[];
}

export const GUIDES: Guide[] = [
  {
    slug: 'icards-alternative',
    title: 'iCards Alternative - Send Free Greeting Cards | PictoCard',
    description:
      'Looking for an iCards alternative? PictoCard is a free way to send custom photo greeting cards by email, on Discord, or to a Wii Message Board.',
    h1: 'A free iCards alternative',
    intro:
      'If you remember sending cards from the iCards channel on the Wii, PictoCard does the same kind of thing today: pick a picture, write a message and send it to a friend. It is free and works from any web browser.',
    sections: [
      {
        h: 'What you can do with PictoCard',
        p: 'Upload any photo or choose a preset, write a message of up to 500 characters, and pick a font and text color. You can see a live preview of the card before you send it.',
      },
      {
        h: 'Where your card can go',
        p: 'Send it by email, as a Discord DM, or as a letter to a Nintendo Wii Message Board using WiiLink and WiiConnect24. Wii letters can include a Mii face, your picture and a letterhead.',
      },
      {
        h: 'Send cards from your console',
        p: 'The free PictoCard homebrew app for Wii, Wii U, 3DS and Switch lets you send cards by email or to a Wii Message Board straight from your console, using photos from your SD card.',
      },
      {
        h: 'In your control',
        p: 'PictoCard is open source. Anyone who receives a card can opt out, and opt back in, for email, Wii and Discord at any time.',
      },
    ],
    faq: [
      {
        q: 'Is PictoCard free?',
        a: 'Yes. PictoCard is free to use and open source.',
      },
      {
        q: 'Do I need an account?',
        a: 'No account is needed to send a card by email or to a Wii. Sending by Discord uses a Discord login.',
      },
      {
        q: 'Is PictoCard the same as iCards?',
        a: 'No. PictoCard is an independent project. It does a similar job: sending a personalized picture card to friends and family.',
      },
    ],
  },
  {
    slug: 'send-message-to-wii',
    title: 'Send a Message to a Wii Message Board | PictoCard',
    description:
      'Send a letter with a picture and a Mii to a Wii Message Board. PictoCard uses WiiLink and WiiConnect24: add it as a friend once, then send as many cards as you like.',
    h1: 'Send a message to a Wii Message Board',
    intro:
      'You can still send letters to a Wii Message Board in 2026. PictoCard delivers your card to the recipient\'s Wii through WiiLink\'s WiiConnect24 service, so it shows up in their Message Board like a letter from a friend.',
    sections: [
      {
        h: 'Step 1: add PictoCard to the Wii',
        p: 'Your Wii and PictoCard need to be friends once before a card can arrive. Open the Message Board, then the Address Book, and add PictoCard\'s Wii Number, or enter your Wii Number on the PictoCard Wii page and PictoCard sends the friend request for you.',
      },
      {
        h: 'Step 2: write the card',
        p: 'Enter the recipient\'s 16-digit Wii Number, write your message and choose a picture. Wii letters can also carry a Mii face and a Wii letterhead.',
      },
      {
        h: 'Step 3: check the Message Board',
        p: 'The Wii picks up new letters when it is online and connected to WiiLink, then the letter appears on the Message Board.',
      },
      {
        h: 'Send from the Wii itself',
        p: 'The PictoCard homebrew app for Wii can send cards to other Wiis from the Homebrew Channel, with Miis from your own Wii.',
      },
    ],
    faq: [
      {
        q: 'What do I need to receive a PictoCard on my Wii?',
        a: 'A Wii connected to WiiLink, with PictoCard added as a friend in the Address Book. The friend request only has to be done once.',
      },
      {
        q: 'Can I send a picture to a Wii?',
        a: 'Yes. A Wii letter can include a picture or a whole PictoCard, a Mii face and a letterhead.',
      },
      {
        q: 'Can the recipient stop getting cards?',
        a: 'Yes. Recipients can opt out at any time on the PictoCard opt-out page.',
      },
    ],
  },
  {
    slug: 'discord-greeting-cards',
    title: 'Send a Greeting Card on Discord | PictoCard',
    description:
      'Send a custom photo greeting card to a friend as a Discord DM. Log in with Discord, design the card with a live preview, and send it for free with PictoCard.',
    h1: 'Send a greeting card on Discord',
    intro:
      'PictoCard can deliver your card as a Discord DM, so a birthday wish or thank-you note lands where your friends already are.',
    sections: [
      {
        h: 'How it works',
        p: 'Choose Discord as the delivery method and log in with Discord. There is no verification code to type. Pick a photo or preset, write a message of up to 500 characters, choose a font and color, and send.',
      },
      {
        h: 'Not just for Discord',
        p: 'The same card can go by email or to a Wii Message Board, so you can reach friends and family wherever they are.',
      },
      {
        h: 'Opt out any time',
        p: 'Anyone who receives cards can opt out, and opt back in, for Discord, email and Wii on the PictoCard opt-out page.',
      },
    ],
    faq: [
      {
        q: 'Do I need a Discord account to send a card?',
        a: 'Only to send by Discord, since that uses a Discord login. Email and Wii cards do not.',
      },
      {
        q: 'Is it free?',
        a: 'Yes, PictoCard is free to use.',
      },
    ],
  },
];
