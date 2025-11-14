// deploy-commands.js
import { REST, Routes, SlashCommandBuilder } from 'discord.js';
import 'dotenv/config';

const commands = [
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Xem thông tin tài khoản theo tên trong game')
    .addStringOption(option =>
      option.setName('ten_nhan_vat')
        .setDescription('Tên trong game của bạn')
        .setRequired(true)
    )
    .toJSON()
];

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

const CLIENT_ID = '1436258580008407111';
const GUILD_ID = '954769377054576681';

(async () => {
  try {
    console.log('🔄 Đang đăng ký lệnh /profile...');
    await rest.put(
      Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
      { body: commands },
    );
    console.log('✅ Slash command đăng ký thành công!');
  } catch (error) {
    console.error('❌ Lỗi:', error);
  }
})();
