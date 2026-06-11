require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const { buildFileContent } = require('./payrollGenerator');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const token = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_PASSWORD = process.env.BOT_PASSWORD || '123456';

if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is missing from .env file!");
  process.exit(1);
}

const bot = new TelegramBot(token, { polling: true });

// Memory storage for user sessions
const userSessions = new Map();
const AUTH_FILE = path.join(__dirname, 'auth.json');

// Default Auth Data
let authData = {
  adminChatId: null,
  authorizedUsers: [],
  inviteCodes: [],
  userNames: {}
};

// Load Auth Data
if (fs.existsSync(AUTH_FILE)) {
  try {
    const data = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
    authData = { ...authData, ...data };
    
    // Backward compatibility with single-user from earlier
    if (data.authorizedChatId && !authData.adminChatId) {
      authData.adminChatId = data.authorizedChatId;
      if (!authData.authorizedUsers.includes(data.authorizedChatId)) {
        authData.authorizedUsers.push(data.authorizedChatId);
      }
    }
  } catch(e) {}
}

const saveAuthData = () => {
  fs.writeFileSync(AUTH_FILE, JSON.stringify(authData, null, 2));
};

const updateBotCommands = async () => {
  try {
    await bot.setMyCommands([
      { command: 'start', description: 'بدء الاستخدام' }
    ]);

    if (authData.adminChatId) {
      await bot.setMyCommands([
        { command: 'start', description: 'بدء الاستخدام' },
        { command: 'users', description: 'قائمة المستخدمين' },
        { command: 'newuser', description: 'إنشاء رمز دعوة' }
      ], {
        scope: { type: 'chat', chat_id: authData.adminChatId }
      });
    }
  } catch (error) {
    console.error("Error setting bot commands:", error);
  }
};

updateBotCommands();

bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  
  if (authData.authorizedUsers.includes(chatId)) {
    userSessions.set(chatId, { step: 'WAITING_FOR_UNIFIED' });
    bot.sendMessage(chatId, "أهلاً بك مجدداً في بوت مسير الرواتب 🤖\n\nيرجى إرسال **الرقم الموحد** للمنشأة للبدء (مثال: 1-2027914):", { parse_mode: 'Markdown' });
    return;
  }

  // Not authorized
  userSessions.set(chatId, { step: 'WAITING_FOR_PASSWORD' });
  bot.sendMessage(chatId, "🔒 هذا البوت محمي. يرجى إرسال كلمة المرور الأساسية أو رمز الدعوة المؤقت لتسجيل الدخول:");
});

bot.onText(/\/newuser/, (msg) => {
  const chatId = msg.chat.id;
  // Only the admin can generate invite codes
  if (chatId === authData.adminChatId) {
    const newCode = crypto.randomBytes(3).toString('hex').toUpperCase(); // generates 6 character hex
    authData.inviteCodes.push(newCode);
    saveAuthData();
    bot.sendMessage(chatId, `✅ تم إنشاء رمز دعوة جديد بنجاح!\n\nقم بإرسال هذا الرمز للمستخدم الجديد ليتمكن من الدخول للبوت:\n\n\`${newCode}\`\n\n(هذا الرمز يُستخدم مرة واحدة فقط وتسجل هويته تلقائياً كعضو مصرح له)`, { parse_mode: 'Markdown' });
  }
});

bot.onText(/\/users/, (msg) => {
  const chatId = msg.chat.id;
  if (chatId === authData.adminChatId) {
    const inlineKeyboard = authData.authorizedUsers.map((id) => {
      const name = authData.userNames && authData.userNames[id] ? authData.userNames[id] : 'بدون اسم';
      const role = id === authData.adminChatId ? ' (المدير)' : '';
      return [{ text: `${id} - ${name}${role}`, callback_data: `manage_${id}` }];
    });
    
    bot.sendMessage(chatId, "👥 **قائمة المستخدمين:**\nاختر مستخدم لإدارته:", { 
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: inlineKeyboard }
    });
  }
});

bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (chatId !== authData.adminChatId) {
    bot.answerCallbackQuery(query.id, { text: "غير مصرح لك." });
    return;
  }

  if (data.startsWith('manage_')) {
    const targetId = parseInt(data.replace('manage_', ''));
    const name = authData.userNames && authData.userNames[targetId] ? authData.userNames[targetId] : 'بدون اسم';
    
    const inlineKeyboard = [
      [{ text: '✏️ تغيير الاسم', callback_data: `rename_${targetId}` }],
      [{ text: '❌ حذف المستخدم', callback_data: `delete_${targetId}` }],
      [{ text: '🔙 رجوع للقائمة', callback_data: 'back_to_users' }]
    ];

    bot.editMessageText(`👤 **المستخدم:** \`${targetId}\`\n🏷 **الاسم الحالي:** ${name}\n\nماذا تريد أن تفعل؟`, {
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: inlineKeyboard }
    });
    bot.answerCallbackQuery(query.id);
  } else if (data.startsWith('rename_')) {
    const targetId = parseInt(data.replace('rename_', ''));
    
    userSessions.set(chatId, { step: 'WAITING_FOR_USER_NAME', targetId: targetId });
    
    bot.sendMessage(chatId, `الرجاء إرسال الاسم الجديد للمستخدم \`${targetId}\` الآن في رسالة:`, { parse_mode: 'Markdown' });
    bot.answerCallbackQuery(query.id);
  } else if (data.startsWith('delete_')) {
    const targetId = parseInt(data.replace('delete_', ''));
    
    if (targetId === authData.adminChatId) {
      bot.answerCallbackQuery(query.id, { text: "لا يمكنك حذف نفسك (المدير).", show_alert: true });
      return;
    }

    if (authData.authorizedUsers.includes(targetId)) {
      authData.authorizedUsers = authData.authorizedUsers.filter(id => id !== targetId);
      saveAuthData();
      userSessions.delete(targetId);
      bot.sendMessage(targetId, "⛔️ تم إيقاف صلاحية وصولك لهذا البوت من قبل الإدارة.").catch(() => {});
      bot.answerCallbackQuery(query.id, { text: "تم الحذف بنجاح." });
      
      bot.editMessageText(`✅ تم حذف المستخدم \`${targetId}\` بنجاح.`, {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'Markdown'
      });
    } else {
      bot.answerCallbackQuery(query.id, { text: "المستخدم غير موجود." });
    }
  } else if (data === 'back_to_users') {
    const inlineKeyboard = authData.authorizedUsers.map((id) => {
      const name = authData.userNames && authData.userNames[id] ? authData.userNames[id] : 'بدون اسم';
      const role = id === authData.adminChatId ? ' (المدير)' : '';
      return [{ text: `${id} - ${name}${role}`, callback_data: `manage_${id}` }];
    });
    
    bot.editMessageText("👥 **قائمة المستخدمين:**\nاختر مستخدم لإدارته:", { 
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: inlineKeyboard }
    });
    bot.answerCallbackQuery(query.id);
  }
});

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  // Ignore commands
  if (!text || text.startsWith('/')) return;

  const isAuthorized = authData.authorizedUsers.includes(chatId);
  const session = userSessions.get(chatId) || {};

  if (!isAuthorized) {
    if (session.step === 'WAITING_FOR_PASSWORD') {
      if (text === ADMIN_PASSWORD) {
        if (!authData.adminChatId) {
          authData.adminChatId = chatId;
        }
        if (!authData.authorizedUsers.includes(chatId)) {
          authData.authorizedUsers.push(chatId);
        }
        saveAuthData();
        updateBotCommands();
        session.step = 'WAITING_FOR_UNIFIED';
        userSessions.set(chatId, session);
        bot.sendMessage(chatId, "✅ تم تسجيل الدخول بصلاحية **مدير البوت**!\n\nيمكنك الآن إرسال **الرقم الموحد** للبدء.\n\n*(تلميح: يمكنك إعطاء صلاحية لأشخاص آخرين عبر إرسال الأمر /newuser لإنشاء رمز دعوة لهم)*", { parse_mode: 'Markdown' });
      } else if (authData.inviteCodes.includes(text)) {
        // Valid invite code
        authData.inviteCodes = authData.inviteCodes.filter(c => c !== text); // Remove code
        if (!authData.authorizedUsers.includes(chatId)) {
          authData.authorizedUsers.push(chatId);
        }
        saveAuthData();
        session.step = 'WAITING_FOR_UNIFIED';
        userSessions.set(chatId, session);
        bot.sendMessage(chatId, "✅ تم تسجيل الدخول بنجاح كعضو إضافي!\n\nالآن، يرجى إرسال **الرقم الموحد** للمنشأة للبدء:");
      } else {
        bot.sendMessage(chatId, "❌ كلمة المرور أو رمز الدعوة غير صحيح. يرجى المحاولة مرة أخرى:");
      }
    }
    return; // Block execution for unauthorized
  }

  if (session.step === 'WAITING_FOR_USER_NAME') {
    const targetId = session.targetId;
    const newName = text.trim();
    
    if (authData.authorizedUsers.includes(targetId)) {
      if (!authData.userNames) authData.userNames = {};
      authData.userNames[targetId] = newName;
      saveAuthData();
      
      bot.sendMessage(chatId, `✅ تم تعيين الاسم للمستخدم \`${targetId}\` إلى: **${newName}**`, { parse_mode: 'Markdown' });
    } else {
      bot.sendMessage(chatId, "❌ هذا المستخدم غير موجود في قائمة المصرح لهم.");
    }
    
    userSessions.set(chatId, { step: 'WAITING_FOR_UNIFIED' }); // reset
    return;
  }

  // From here, user is authorized
  if (session.step === 'WAITING_FOR_UNIFIED') {
    session.unifiedNumber = text.trim();
    session.step = 'WAITING_FOR_IDS';
    userSessions.set(chatId, session);

    bot.sendMessage(chatId, `تم حفظ الرقم الموحد: *${session.unifiedNumber}*\n\nالآن، الرجاء إرسال **أرقام الهويات** (كل رقم في سطر) أو لصق محتوى ملف مسير الرواتب القديم بالكامل:`, { parse_mode: 'Markdown' });
  } 
  else if (session.step === 'WAITING_FOR_IDS') {
    const employeesText = text;
    
    const processingMsg = await bot.sendMessage(chatId, "جاري معالجة البيانات وتوليد الملف... ⏳");

    try {
      const result = buildFileContent(session.unifiedNumber, employeesText);
      
      if (result.error) {
        bot.sendMessage(chatId, `❌ حدث خطأ:\n${result.error}\n\nيرجى المحاولة مرة أخرى أو إرسال هويات صحيحة.`);
        return;
      }

      const fileBuffer = Buffer.from(result.content, 'utf-8');
      
      await bot.sendDocument(chatId, fileBuffer, {}, {
        filename: result.filename,
        contentType: 'text/plain'
      });
      
      bot.deleteMessage(chatId, processingMsg.message_id).catch(() => {});
      bot.sendMessage(chatId, "✅ تم إرسال الملف بنجاح!\n\nإذا أردت إنشاء ملف جديد، قم بإرسال **الرقم الموحد** مباشرة، أو اضغط /start", { parse_mode: 'Markdown' });
      
      userSessions.set(chatId, { step: 'WAITING_FOR_UNIFIED' });
      
    } catch (error) {
      console.error(error);
      bot.sendMessage(chatId, "❌ حدث خطأ غير متوقع أثناء توليد الملف.");
    }
  }
});

bot.on("polling_error", (msg) => console.log(msg));

console.log('Bot is running with Multi-User Auth enabled...');

// Dummy HTTP server for cloud platforms (e.g., Render, Heroku) that require a port to be bound
const http = require('http');
const port = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain');
  res.end('Bot is running!\n');
});
server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
