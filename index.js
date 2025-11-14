import 'dotenv/config';
import puppeteer from 'puppeteer';
import {
  Client,
  GatewayIntentBits,
  Events,
  EmbedBuilder,
  AttachmentBuilder,
  MessageFlags,
} from 'discord.js';

const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('❌ Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

// === CONFIG ===
const WAIT_BEFORE_SCREEN = 15000; // tăng thêm tí thời gian cho server chậm
const CACHE_TTL = 60;
const USE_LOCAL_CHROME = false;
const LOCAL_CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const cache = new Map();
let browser;

// === Puppeteer setup ===
async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  const launchOpts = {
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  };
  if (USE_LOCAL_CHROME) launchOpts.executablePath = LOCAL_CHROME_PATH;
  browser = await puppeteer.launch(launchOpts);
  return browser;
}

// === Fetch + Screenshot ===
async function fetchBattleye(name) {
  const input = String(name || '').trim();
  if (!input) return { ok: false, error: 'empty input' };

  const url = `https://battleye.dudx.info/n/${encodeURIComponent(input)}`;
  const b = await getBrowser();
  const page = await b.newPage();

  try {
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
    );

    // Vào trang, đợi network ổn định hơn
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

    // Đợi body có mặt
    await page.waitForSelector('body', { timeout: 10000 }).catch(() => {});

    // Đợi profile-container xuất hiện (khung nhân vật / error)
    await page.waitForSelector('.profile-container', { timeout: 20000 }).catch(() => {});

    // Đợi thêm cho ảnh #profile_picture load xong (hoặc bị ẩn trong case name không tồn tại)
    try {
      await page.waitForFunction(
        () => {
          const img = document.querySelector('#profile_picture');
          if (!img) return true; // không có ảnh thì thôi, tiếp tục
          const style = window.getComputedStyle(img);
          // Nếu ảnh đang bị ẩn (ví dụ name không tồn tại) thì cũng cứ cho qua
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.opacity === '0'
          ) {
            return true;
          }
          // Ảnh đã load xong
          return img.complete && img.naturalWidth > 0;
        },
        { timeout: 20000 }
      );
    } catch (e) {
      // Lỗi dạng "detached frame" thì bỏ qua, không cho crash luôn
      console.warn('waitForFunction error (ignored):', e.message || e);
    }

    // Thêm một tí delay nữa cho chắc
    await new Promise((r) => setTimeout(r, WAIT_BEFORE_SCREEN));

    // Đọc trực tiếp text trong #status
    const info = await page.evaluate(() => {
      const statusEl = document.querySelector('#status');
      const statusText = statusEl ? statusEl.innerText.toLowerCase() : '';
      const bodyText = document.body.innerText.toLowerCase();
      return { statusText, bodyText };
    });

    const status = info.statusText || '';
    const bodyLower = info.bodyText || '';

    // === PHÂN LOẠI TRẠNG THÁI DỰA TRÊN #status ===
    const isNotFound =
      status.includes('error: name does not exist') ||
      bodyLower.includes('error: name does not exist');

    const isBanned =
      status.includes('banned') &&
      !status.includes('not banned');

    let banned;
    let rawText;

    if (isNotFound) {
      banned = null;
      rawText = '⚠ Error: Name does not exist.';
    } else if (isBanned) {
      banned = true;
      rawText = '🚫 Banned.';
    } else {
      banned = false;
      rawText = '✔ Not banned.';
    }

    // === Chụp hình: ưu tiên .profile-container ===
    let card = await page.$('.profile-container');

    // fallback nếu có vấn đề
    if (!card) {
      card =
        (await page.$('.card-body > div')) ||
        (await page.$('.card-body')) ||
        (await page.$('.card')) ||
        (await page.$('main'));
    }

    let screenshotBuffer;

    if (card) {
      try {
        screenshotBuffer = await card.screenshot({ type: 'png' });
      } catch (err) {
        screenshotBuffer = await page.screenshot({ type: 'png', fullPage: false });
      }
    } else {
      screenshotBuffer = await page.screenshot({ type: 'png', fullPage: false });
    }

    await page.close();

    return {
      ok: true,
      url,
      banned,
      raw: rawText,
      screenshotBuffer,
    };

  } catch (err) {
    console.error('fetchBattleye error:', err);
    await page.close().catch(() => {});
    // Đừng trả message kỹ thuật cho user nữa
    return { ok: false, error: 'Hệ thống tra cứu đang gặp lỗi, vui lòng thử lại sau.' };
  }
}

// === Render Discord Embed ===
function renderResult(input, result) {
  let title;
  let color;

  if (result.banned === true) {
    title = 'BattlEye Check — 🚫 BANNED';
    color = 0xff0000;
  } else if (result.banned === false) {
    title = 'BattlEye Check — ✅ NOT BANNED';
    color = 0x00cc66;
  } else {
    title = 'BattlEye Check — ❗KHONG TIM THAY TEN';
    color = 0xffa500;
  }

  const embed = new EmbedBuilder()
    .setTitle(title)
    .addFields(
      { name: 'ten_nhan_vat', value: input },
      { name: 'Link tra cứu', value: result.url },
      { name: 'Chi tiết', value: result.raw }
    )
    .setColor(color)
    .setTimestamp();

  if (result.screenshotBuffer) {
    const file = new AttachmentBuilder(result.screenshotBuffer, {
      name: 'result.png',
    });
    embed.setImage('attachment://result.png');
    return { embed, files: [file] };
  }

  return { embed, files: [] };
}

// === Discord Event Handlers ===
client.once(Events.ClientReady, async () => {
  console.log(`✅ Bot sẵn sàng: ${client.user.tag}`);
  try {
    await getBrowser();
    console.log('🟢 Puppeteer ready');
  } catch (err) {
    console.error('Puppeteer launch error:', err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'profile') return;

  try {
    await interaction.deferReply({ ephemeral: false }).catch(() => {});

    const input = (interaction.options.getString('ten_nhan_vat') || '').trim();
    if (!input) {
      await interaction.editReply('⚠️ Vui lòng nhập **tên hoặc Rockstar ID**.');
      return;
    }

    console.log(`[${input}] bắt đầu tra cứu...`);

    const cacheKey = input.toLowerCase();
    const now = Date.now();

    if (cache.has(cacheKey)) {
      const rec = cache.get(cacheKey);
      if (now - rec.ts < CACHE_TTL * 1000) {
        const { embed, files } = renderResult(input, rec.result);
        await interaction.editReply({ embeds: [embed], files });
        return;
      } else {
        cache.delete(cacheKey);
      }
    }

    const result = await fetchBattleye(input);
    if (!result.ok) {
      await interaction.editReply(`⚠️ Lỗi khi tra cứu: ${result.error}`);
      return;
    }

    cache.set(cacheKey, { result, ts: Date.now() });

    const { embed, files } = renderResult(input, result);
    await interaction.editReply({ embeds: [embed], files });

  } catch (err) {
    console.error('❌ Lỗi xử lý interaction:', err);

    if (!interaction.deferred && !interaction.replied) {
      await interaction
        .reply({ content: '❌ Lỗi khi thực thi lệnh.', ephemeral: true })
        .catch(() => {});
    } else {
      await interaction
        .editReply('❌ Lỗi khi thực thi lệnh.')
        .catch(() => {});
    }
  }
});

// === Error Logs ===
client.on('error', (e) => console.error('Client error:', e));
client.on('shardError', (e) => console.error('Shard error:', e));
process.on('unhandledRejection', (e) => console.error('UnhandledRejection:', e));
process.on('uncaughtException', (e) => console.error('UncaughtException:', e));

// === Start Bot ===
client.login(TOKEN);

