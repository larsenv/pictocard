'use strict';

const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ActivityType
} = require('discord.js');

let config;
try {
  config = require('../config');
} catch {
  config = require('../config.example');
}

const { discordOptOuts: optedOutUsers } = require('./optouts');

// In-memory set tracking thank-you interactions that have already been sent.
// Entries are in the format `${messageId}:${userId}` to prevent duplicate thanks.
const sentThanks = new Set();
const SENT_THANKS_MAX_SIZE = 10_000;

/**
 * Add a key to sentThanks. When the set reaches SENT_THANKS_MAX_SIZE,
 * the oldest half of entries are pruned to keep memory bounded.
 * @param {string} key
 */
function recordThanks(key) {
  if (sentThanks.size >= SENT_THANKS_MAX_SIZE) {
    const pruneCount = Math.floor(SENT_THANKS_MAX_SIZE / 2);
    let deletedCount = 0;
    for (const entry of sentThanks) {
      if (deletedCount++ >= pruneCount) break;
      sentThanks.delete(entry);
    }
  }
  sentThanks.add(key);
}

const BOT_READY_TIMEOUT_MS = 30_000;

// Names and messages are written by the sender: they must not ping anyone, and a
// name must not break out of the bold markup around it.
const NO_MENTIONS = { parse: [] };
const plainName = (name) => String(name || '').replace(/[\r\n\t]+/g, ' ').replace(/([\\*_~`|>])/g, '\\$1').trim().slice(0, 100) || 'Someone';
// What a person is told when Discord refuses a message; the details stay in the log.
const DM_FAILED = 'Discord could not deliver the message. They may not accept direct messages from server members.';
const USERNAME_SEARCH_LIMIT = 5;

let botClient = null;
let botReady = false;

/**
 * Register slash commands and initialise the Discord bot.
 * Only connects if config.discord.enabled is true.
 */
async function initBot() {
  if (!config.discord || !config.discord.enabled) {
    return;
  }

  const commands = [
    new SlashCommandBuilder()
      .setName('optout')
      .setDescription('Opt out of receiving PictoCards via Discord DMs')
      .toJSON(),
    new SlashCommandBuilder()
      .setName('optin')
      .setDescription('Opt back in to receiving PictoCards via Discord DMs')
      .toJSON()
  ];

  // Register commands globally
  const rest = new REST({ version: '10' }).setToken(config.discord.token);
  try {
    await rest.put(Routes.applicationCommands(config.discord.clientId), {
      body: commands
    });
  } catch (err) {
    console.error('[Discord] Failed to register slash commands:', err.message);
  }

  botClient = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
    presence: {
      activities: [
        {
          name: 'Custom Status',
          type: ActivityType.Custom,
          state: 'https://pictocard.net/'
        }
      ]
    }
  });

  botClient.on('interactionCreate', async (interaction) => {
    if (interaction.isButton() && interaction.customId.startsWith('thank_sender:')) {
      const senderUserId = interaction.customId.slice('thank_sender:'.length);
      if (senderUserId) {
        const thanksKey = `${interaction.message.id}:${interaction.user.id}`;
        if (sentThanks.has(thanksKey)) {
          await interaction.reply({
            content: '⚠️ You have already sent your thanks for this PictoCard!',
            flags: MessageFlags.Ephemeral
          });
          return;
        }
        try {
          const sender = await botClient.users.fetch(senderUserId);
          const dmChannel = await sender.createDM();
          const thankerName = interaction.user.displayName || interaction.user.username;
          await dmChannel.send({
            content: `💌 **${plainName(thankerName)}** says thank you for the PictoCard!`,
            allowedMentions: NO_MENTIONS
          });
          recordThanks(thanksKey);
          await interaction.reply({
            content: '✅ Your thanks has been sent!',
            flags: MessageFlags.Ephemeral
          });
        } catch (err) {
          console.error('[Discord] thank_sender interaction error:', err.message);
          await interaction.reply({
            content: 'Could not send your thanks. Please try again.',
            flags: MessageFlags.Ephemeral
          });
        }
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const username = interaction.user.username;

    // Both the username and the ID are recorded: usernames can be changed or
    // given up, so the ID is what makes an opt-out stick.
    if (interaction.commandName === 'optout') {
      optedOutUsers.add(username);
      optedOutUsers.add(interaction.user.id);
      await interaction.reply({
        content:
          '✅ You have opted out of receiving PictoCards via Discord. Use `/optin` to reverse this.',
        flags: MessageFlags.Ephemeral
      });
    } else if (interaction.commandName === 'optin') {
      optedOutUsers.delete(username);
      optedOutUsers.delete(interaction.user.id);
      await interaction.reply({
        content: '✅ You have opted back in to receiving PictoCards via Discord.',
        flags: MessageFlags.Ephemeral
      });
    }
  });

  // Wait for the clientReady event so the bot is fully connected before initBot resolves
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Discord bot ready timeout after 30s')),
      BOT_READY_TIMEOUT_MS
    );
    botClient.once('clientReady', () => {
      clearTimeout(timeout);
      botReady = true;
      botClient.user?.setPresence({
        activities: [
          {
            name: 'Custom Status',
            type: ActivityType.Custom,
            state: 'https://pictocard.net/'
          }
        ]
      });
      console.log(`[Discord] Bot logged in as ${botClient.user.tag}`);
      resolve();
    });
    botClient.login(config.discord.token).catch((err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

/**
 * Check whether a Discord user has opted out, by username and/or user ID.
 * @param {string} username - Discord username (without discriminator)
 * @param {string|null} [userId] - Discord user ID, when known
 * @returns {boolean}
 */
function isUserOptedOut(username, userId = null) {
  return optedOutUsers.has(username) || (!!userId && optedOutUsers.has(userId));
}

/**
 * Send a greeting card to a Discord user by username via DM.
 * @param {string} username           - Discord username to look up
 * @param {string} senderDisplayName  - The sender's chosen display name
 * @param {string} message            - Message to include
 * @param {Buffer} cardImageBuffer    - PNG image buffer
 * @param {string|null} senderUserId  - Sender's Discord user ID (to attach "Send Thanks" button)
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function sendCardToDiscordUser(
  username,
  senderDisplayName,
  message,
  cardImageBuffer,
  senderUserId = null
) {
  if (!botClient || !botReady) {
    return { success: false, error: 'Discord bot is not connected.' };
  }

  if (isUserOptedOut(username)) {
    return {
      success: false,
      error: 'That user has opted out of receiving cards via Discord.'
    };
  }

  try {
    // Fetch user by username - requires guild membership. Try searching all cached guilds.
    let targetUser = null;
    for (const guild of botClient.guilds.cache.values()) {
      try {
        const members = await guild.members.search({
          query: username,
          limit: USERNAME_SEARCH_LIMIT
        });
        const match = members.find((m) => m.user.username === username);
        if (match) {
          targetUser = match.user;
          break;
        }
      } catch {
        // Continue searching other guilds
      }
    }

    if (!targetUser) {
      return {
        success: false,
        error: `Could not find Discord user "${username}" in any shared server.`
      };
    }

    // The username check above misses someone who opted out and then changed
    // their username; the ID does not change.
    if (optedOutUsers.has(targetUser.id)) {
      return {
        success: false,
        error: 'That user has opted out of receiving cards via Discord.'
      };
    }

    const dmChannel = await targetUser.createDM();
    const attachment = new AttachmentBuilder(cardImageBuffer, {
      name: 'pictocard.png'
    });

    const from = plainName(senderDisplayName);
    const content = (message
      ? `🎉 **${from}** sent you a PictoCard!\n\n${message}`
      : `🎉 **${from}** sent you a PictoCard!`).slice(0, 2000);

    const components = [];
    if (senderUserId) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`thank_sender:${senderUserId}`)
          .setLabel('Send Thanks 💌')
          .setStyle(ButtonStyle.Secondary)
      );
      components.push(row);
    }

    await dmChannel.send({
      content,
      files: [attachment],
      allowedMentions: NO_MENTIONS,
      ...(components.length ? { components } : {})
    });
    return { success: true };
  } catch (err) {
    console.error('[Discord] sendCardToDiscordUser error:', err.message);
    return { success: false, error: DM_FAILED };
  }
}

/**
 * Send a 6-digit verification code to a Discord user via DM.
 * @param {string} username      - Discord username to look up (used if userId not provided)
 * @param {string} code          - 6-digit verification code
 * @param {string|null} userId   - Discord user ID from OAuth (preferred; bypasses guild search)
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function sendVerificationCodeViaDM(username, code, userId = null) {
  if (!botClient || !botReady) {
    return {
      success: false,
      error: 'Discord bot is not connected. Make sure you have invited the bot to a shared server.'
    };
  }

  try {
    let targetUser = null;

    if (userId) {
      // Use the OAuth user ID directly - no guild search needed
      try {
        targetUser = await botClient.users.fetch(userId);
      } catch (err) {
        console.warn(
          '[Discord] Failed to fetch user by ID, falling back to guild search:',
          err.message
        );
      }
    }

    if (!targetUser && username) {
      for (const guild of botClient.guilds.cache.values()) {
        try {
          const members = await guild.members.search({
            query: username,
            limit: USERNAME_SEARCH_LIMIT
          });
          const match = members.find((m) => m.user.username === username);
          if (match) {
            targetUser = match.user;
            break;
          }
        } catch {
          // Continue searching other guilds
        }
      }
    }

    if (!targetUser) {
      return {
        success: false,
        error: `Could not find Discord user "${username}" in any shared server. Make sure the bot is in a server with you.`
      };
    }

    const dmChannel = await targetUser.createDM();
    await dmChannel.send(
      `🔐 Your PictoCard verification code is: **${code}**\n\nThis code expires in 10 minutes. Do not share it with anyone.`
    );
    return { success: true };
  } catch (err) {
    console.error('[Discord] sendVerificationCodeViaDM error:', err.message);
    return { success: false, error: DM_FAILED };
  }
}

/**
 * Send a delivery confirmation DM to the sender after a card is sent via Discord.
 * Errors are swallowed - confirmation is best-effort.
 * @param {string} senderUsername    - Sender's Discord username (used if userId not provided)
 * @param {string} recipientUsername - Recipient's Discord username
 * @param {Buffer} [cardImageBuffer] - Optional card PNG buffer to attach
 * @param {string|null} senderUserId - Sender's Discord user ID from OAuth (preferred)
 */
async function sendConfirmationViaDM(
  senderUsername,
  recipientUsername,
  cardImageBuffer,
  senderUserId = null
) {
  if (!botClient || !botReady) return;

  try {
    let targetUser = null;

    if (senderUserId) {
      try {
        targetUser = await botClient.users.fetch(senderUserId);
      } catch (err) {
        console.warn(
          '[Discord] Failed to fetch sender by ID, falling back to guild search:',
          err.message
        );
      }
    }

    if (!targetUser && senderUsername) {
      for (const guild of botClient.guilds.cache.values()) {
        try {
          const members = await guild.members.search({
            query: senderUsername,
            limit: USERNAME_SEARCH_LIMIT
          });
          const match = members.find((m) => m.user.username === senderUsername);
          if (match) {
            targetUser = match.user;
            break;
          }
        } catch {
          // Continue
        }
      }
    }

    if (!targetUser) return;
    const dmChannel = await targetUser.createDM();

    const content = `✅ Your PictoCard was successfully delivered to **${plainName(recipientUsername)}** via Discord!`;
    if (cardImageBuffer) {
      const attachment = new AttachmentBuilder(cardImageBuffer, {
        name: 'pictocard.png'
      });
      await dmChannel.send({ content, files: [attachment], allowedMentions: NO_MENTIONS });
    } else {
      await dmChannel.send({ content, allowedMentions: NO_MENTIONS });
    }
  } catch (err) {
    console.error('[Discord] sendConfirmationViaDM error:', err.message);
  }
}

module.exports = {
  initBot,
  isUserOptedOut,
  sendCardToDiscordUser,
  sendVerificationCodeViaDM,
  sendConfirmationViaDM
};
