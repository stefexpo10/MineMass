require('dotenv').config();
const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, PermissionFlagsBits,
  ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
} = require('discord.js');

const {
  TOKEN, CLIENT_ID, GUILD_ID, WELCOME_CHANNEL_ID,
  TICKET_CATEGORY_ID, STAFF_ROLE_ID, LOG_CHANNEL_ID,
} = process.env;

if (!TOKEN || !CLIENT_ID) {
  console.error('Lipsesc TOKEN sau CLIENT_ID din .env');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// ───────────────────────── Comenzi ─────────────────────────
const commands = [
  new SlashCommandBuilder().setName('ban').setDescription('Banează un membru')
    .addUserOption(o => o.setName('user').setDescription('Membrul').setRequired(true))
    .addStringOption(o => o.setName('motiv').setDescription('Motivul'))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  new SlashCommandBuilder().setName('unban').setDescription('Debanează un utilizator')
    .addStringOption(o => o.setName('user_id').setDescription('ID-ul utilizatorului').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  new SlashCommandBuilder().setName('timeout').setDescription('Dă timeout unui membru')
    .addUserOption(o => o.setName('user').setDescription('Membrul').setRequired(true))
    .addIntegerOption(o => o.setName('minute').setDescription('Durata în minute (max 40320 = 28 zile)')
      .setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption(o => o.setName('motiv').setDescription('Motivul'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

  new SlashCommandBuilder().setName('untimeout').setDescription('Scoate timeout-ul unui membru')
    .addUserOption(o => o.setName('user').setDescription('Membrul').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

  new SlashCommandBuilder().setName('mute').setDescription('Dă mute (rol Muted) unui membru')
    .addUserOption(o => o.setName('user').setDescription('Membrul').setRequired(true))
    .addStringOption(o => o.setName('motiv').setDescription('Motivul'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

  new SlashCommandBuilder().setName('unmute').setDescription('Scoate mute-ul unui membru')
    .addUserOption(o => o.setName('user').setDescription('Membrul').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

  new SlashCommandBuilder().setName('clear').setDescription('Șterge mesaje din canal')
    .addIntegerOption(o => o.setName('numar').setDescription('Câte mesaje (1-100)')
      .setMinValue(1).setMaxValue(100).setRequired(true))
    .addUserOption(o => o.setName('user').setDescription('Șterge doar mesajele acestui membru'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  new SlashCommandBuilder().setName('ticket-setup').setDescription('Trimite panoul de tickete în acest canal')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
].map(c => c.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log('Comenzi înregistrate.');
}

// ───────────────────────── Helpers ─────────────────────────
async function logAction(guild, text) {
  if (!LOG_CHANNEL_ID) return;
  const ch = guild.channels.cache.get(LOG_CHANNEL_ID);
  if (ch) ch.send(text).catch(() => {});
}

// Moderatorul trebuie să fie mai sus în ierarhie decât ținta
function canAct(interaction, target) {
  if (!target) return true;
  const g = interaction.guild;
  if (target.id === g.ownerId) return false;
  if (interaction.user.id === g.ownerId) return true;
  return interaction.member.roles.highest.position > target.roles.highest.position;
}

async function getMutedRole(guild) {
  let role = guild.roles.cache.find(r => r.name === 'Muted');
  if (role) return role;
  role = await guild.roles.create({ name: 'Muted', permissions: [], reason: 'Rol pentru mute' });
  await guild.channels.fetch();
  for (const ch of guild.channels.cache.values()) {
    if (!ch.permissionOverwrites) continue;
    await ch.permissionOverwrites.edit(role, {
      SendMessages: false, AddReactions: false, Speak: false,
      SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false,
    }).catch(() => {});
  }
  return role;
}

const eph = { flags: MessageFlags.Ephemeral };

// ───────────────────────── Evenimente ─────────────────────────
client.once('clientReady', async () => {
  console.log(`Conectat ca ${client.user.tag}`);
  try { await registerCommands(); } catch (e) { console.error('Eroare la înregistrarea comenzilor:', e); }
});

// Mesaj de bun venit
client.on('guildMemberAdd', async member => {
  const channel = (WELCOME_CHANNEL_ID && member.guild.channels.cache.get(WELCOME_CHANNEL_ID))
    || member.guild.systemChannel;
  if (!channel) return;
  channel.send(`Bine ai venit pe MineMass ${member}`).catch(console.error);
});

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) return await handleCommand(interaction);
    if (interaction.isButton()) return await handleButton(interaction);
  } catch (err) {
    console.error(err);
    const msg = { content: '❌ A apărut o eroare.', ...eph };
    if (interaction.deferred || interaction.replied) interaction.followUp(msg).catch(() => {});
    else interaction.reply(msg).catch(() => {});
  }
});

// ───────────────────────── Comenzi: logică ─────────────────────────
async function handleCommand(i) {
  const { commandName, guild } = i;
  const reason = i.options.getString('motiv') || 'Fără motiv';
  const tag = `${i.user.tag}`;

  switch (commandName) {
    case 'ban': {
      const user = i.options.getUser('user');
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (user.id === i.user.id) return i.reply({ content: '❌ Nu te poți bana singur.', ...eph });
      if (member && (!member.bannable || !canAct(i, member)))
        return i.reply({ content: '❌ Nu pot bana acest membru (rol prea mare).', ...eph });
      await guild.members.ban(user.id, { reason: `${reason} | de ${tag}` });
      await i.reply(`🔨 **${user.tag}** a fost banat. Motiv: ${reason}`);
      return logAction(guild, `🔨 BAN: ${user.tag} de către ${tag} — ${reason}`);
    }

    case 'unban': {
      const id = i.options.getString('user_id').trim();
      await guild.members.unban(id, `de ${tag}`)
        .then(() => i.reply(`✅ Utilizatorul \`${id}\` a fost debanat.`))
        .catch(() => i.reply({ content: '❌ ID invalid sau utilizatorul nu e banat.', ...eph }));
      return logAction(guild, `✅ UNBAN: ${id} de către ${tag}`);
    }

    case 'timeout': {
      const user = i.options.getUser('user');
      const minutes = i.options.getInteger('minute');
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (!member) return i.reply({ content: '❌ Membrul nu e pe server.', ...eph });
      if (!member.moderatable || !canAct(i, member))
        return i.reply({ content: '❌ Nu pot da timeout acestui membru.', ...eph });
      await member.timeout(minutes * 60 * 1000, `${reason} | de ${tag}`);
      await i.reply(`⏳ **${user.tag}** are timeout ${minutes} minute. Motiv: ${reason}`);
      return logAction(guild, `⏳ TIMEOUT: ${user.tag} ${minutes}m de către ${tag} — ${reason}`);
    }

    case 'untimeout': {
      const user = i.options.getUser('user');
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (!member) return i.reply({ content: '❌ Membrul nu e pe server.', ...eph });
      await member.timeout(null, `de ${tag}`);
      await i.reply(`✅ Timeout-ul lui **${user.tag}** a fost scos.`);
      return logAction(guild, `✅ UNTIMEOUT: ${user.tag} de către ${tag}`);
    }

    case 'mute': {
      const user = i.options.getUser('user');
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (!member) return i.reply({ content: '❌ Membrul nu e pe server.', ...eph });
      if (!canAct(i, member)) return i.reply({ content: '❌ Nu poți da mute acestui membru.', ...eph });
      await i.deferReply();
      const role = await getMutedRole(guild);
      await member.roles.add(role, `${reason} | de ${tag}`);
      await i.editReply(`🔇 **${user.tag}** a primit mute. Motiv: ${reason}`);
      return logAction(guild, `🔇 MUTE: ${user.tag} de către ${tag} — ${reason}`);
    }

    case 'unmute': {
      const user = i.options.getUser('user');
      const member = await guild.members.fetch(user.id).catch(() => null);
      const role = guild.roles.cache.find(r => r.name === 'Muted');
      if (!member || !role || !member.roles.cache.has(role.id))
        return i.reply({ content: '❌ Membrul nu are mute.', ...eph });
      await member.roles.remove(role, `de ${tag}`);
      await i.reply(`🔊 **${user.tag}** nu mai are mute.`);
      return logAction(guild, `🔊 UNMUTE: ${user.tag} de către ${tag}`);
    }

    case 'clear': {
      const amount = i.options.getInteger('numar');
      const target = i.options.getUser('user');
      await i.deferReply(eph);
      let msgs = await i.channel.messages.fetch({ limit: 100 });
      if (target) msgs = msgs.filter(m => m.author.id === target.id);
      const toDelete = [...msgs.values()].slice(0, amount);
      // true = ignoră mesajele mai vechi de 14 zile (limită Discord)
      const deleted = await i.channel.bulkDelete(toDelete, true).catch(() => null);
      if (!deleted) return i.editReply('❌ Nu am putut șterge mesajele (verifică permisiunile botului).');
      await i.editReply(`🧹 Am șters ${deleted.size} mesaje.`);
      return logAction(guild, `🧹 CLEAR: ${deleted.size} mesaje în ${i.channel} de către ${tag}`);
    }

    case 'ticket-setup': {
      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle('🎫 Suport MineMass')
        .setDescription('Ai nevoie de ajutor? Apasă butonul de mai jos pentru a deschide un ticket.');
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_open').setLabel('Deschide ticket').setEmoji('🎫').setStyle(ButtonStyle.Success),
      );
      await i.channel.send({ embeds: [embed], components: [row] });
      return i.reply({ content: '✅ Panoul de tickete a fost trimis.', ...eph });
    }
  }
}

// ───────────────────────── Tickete ─────────────────────────
async function handleButton(i) {
  const { guild, user } = i;

  if (i.customId === 'ticket_open') {
    const existing = guild.channels.cache.find(c => c.topic === `ticket:${user.id}`);
    if (existing) return i.reply({ content: `❌ Ai deja un ticket: ${existing}`, ...eph });

    await i.deferReply(eph);

    const overwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
      { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
    ];
    if (STAFF_ROLE_ID) {
      overwrites.push({ id: STAFF_ROLE_ID, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
    }

    const safeName = user.username.toLowerCase().replace(/[^a-z0-9]/g, '') || user.id;
    const channel = await guild.channels.create({
      name: `ticket-${safeName}`,
      type: ChannelType.GuildText,
      parent: TICKET_CATEGORY_ID || null,
      topic: `ticket:${user.id}`,
      permissionOverwrites: overwrites,
    });

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🎫 Ticket deschis')
      .setDescription('Descrie problema ta și un membru al staff-ului îți va răspunde în curând.');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close').setLabel('Închide ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    );
    await channel.send({
      content: `${user}${STAFF_ROLE_ID ? ` <@&${STAFF_ROLE_ID}>` : ''}`,
      embeds: [embed],
      components: [row],
    });
    await i.editReply(`✅ Ticket creat: ${channel}`);
    return logAction(guild, `🎫 Ticket deschis de ${user.tag}: ${channel}`);
  }

  if (i.customId === 'ticket_close') {
    const isOwner = i.channel.topic === `ticket:${user.id}`;
    const isStaff = (STAFF_ROLE_ID && i.member.roles.cache.has(STAFF_ROLE_ID))
      || i.member.permissions.has(PermissionFlagsBits.ManageChannels);
    if (!isOwner && !isStaff) return i.reply({ content: '❌ Nu poți închide acest ticket.', ...eph });

    await i.reply('🔒 Ticket-ul se închide în 5 secunde...');
    logAction(guild, `🔒 Ticket ${i.channel.name} închis de ${user.tag}`);
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  }
}

client.login(TOKEN);
