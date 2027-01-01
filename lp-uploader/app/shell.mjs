// Окно приложения и защита вокруг него.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerSaveBlocker, session, shell, systemPreferences, Tray } from 'electron';
import { Engine } from './engine.mjs';
import { home } from '../src/paths.mjs';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const pageUrl = pathToFileURL(file('index.html')).href;

async function touchId(reason) {
  if (process.platform !== 'darwin') return;
  if (!systemPreferences.canPromptTouchID())
    throw new Error('Touch ID недоступен. Откройте крышку Mac и проверьте, что отпечаток добавлен в Системных настройках.');
  await systemPreferences.promptTouchID(reason).catch(() => {
    throw new Error('Touch ID не подтверждён, ничего не запущено.');
  });
}

// Уменьшаем фото до размера бирки: в окно не попадает исходный файл
function thumb(buffer, type) {
  const image = nativeImage.createFromBuffer(buffer);
  if (!image.isEmpty()) return image.resize({ width: 120, quality: 'good' }).toDataURL();
  return buffer.length < 1_500_000 ? `data:${type};base64,${buffer.toString('base64')}` : '';
}

export function createApp({ auth = touchId, confirm, ...options } = {}) {
  // Второй экземпляр и запуск с отладочным портом не нужны никому, кроме взломщика
  if (!app.requestSingleInstanceLock()) return app.quit();
  if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe'].some((s) => app.commandLine.hasSwitch(s))) return app.exit(1);

  let win;
  let tray;
  let quitting = false;
  let blocker = null;
  const engine = new Engine({
    thumb,
    ...options,
    emit: (name, data) => {
      if (name === 'running') {
        if (data) blocker = powerSaveBlocker.start('prevent-app-suspension');
        else if (blocker !== null) powerSaveBlocker.stop(blocker);
      }
      if (win && !win.isDestroyed()) win.webContents.send('event', name, data);
    },
  });
  confirm ??= async (message, detail, ok) =>
    (await dialog.showMessageBox(win, { type: 'warning', message, detail, buttons: ['Отмена', ok], defaultId: 0, cancelId: 0 })).response === 1;

  // Обычный Chrome закрываем только с согласия: в нём могут быть несохранённые правки
  const takeBack = async () => engine.chrome !== 'free' || confirm('Закрыть Chrome, в котором вы работаете?',
    'Приложение откроет его снова уже для себя. Сначала сохраните в нём свои изменения.', 'Закрыть и продолжить');

  const commands = {
    state: () => engine.state(),
    chrome: async () => { if (await takeBack()) await engine.openChrome(); },
    free: async (check) => {
      if (engine.unfinished() && !(await confirm('Открыть обычный Chrome?',
        'Вкладки с незаконченными вещами закроются. Если там есть что сохранить, сначала сохраните.', 'Открыть'))) return;
      await engine.freeChrome(check);
    },
    find: (sku) => engine.find(sku),
    approve: (skus) => engine.approve(skus),
    stop: () => engine.stop(),
    start: async (request) => {
      if (engine.running) throw new Error('Работа уже идёт.');
      if (request?.mode === 'upload' && engine.openCards() && !(await confirm('Карточки LP сохранены?',
        'В Chrome ещё открыты карточки LP. Если не нажать в них Save & Close, на площадки уйдут пустые черновики.', 'Всё сохранено'))) return;
      if (!(await takeBack())) return;
      await auth({ link: 'привязать объявления к List Perfectly', card: 'заполнить карточки List Perfectly' }[request?.mode] ?? 'загрузить черновики');
      return engine.start(request);
    },
    repeat: async (request) => {
      const site = engine.canRepeat(request);
      if (!(await confirm(`Загрузить ${request.sku} на ${site} заново?`,
        `Сначала проверьте черновики ${site}. Если черновик этой вещи там уже есть, удалите его, иначе появится дубль.`, 'Загрузить заново'))) return;
      if (!(await takeBack())) return;
      await auth('загрузить черновик заново');
      return engine.repeat(request);
    },
  };
  for (const [name, run] of Object.entries(commands))
    ipcMain.handle(name, async (event, arg) => {
      if (event.senderFrame !== win?.webContents.mainFrame || event.senderFrame.url !== pageUrl) return { error: 'Запрос отклонён.' };
      try {
        return { value: (await run(arg)) ?? null };
      } catch (e) {
        return { error: e.message };
      }
    });

  app.on('web-contents-created', (_, contents) => {
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.on('will-attach-webview', (e) => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  function show() {
    if (win && !win.isDestroyed()) {
      win.show();
      return win.focus();
    }
    win = new BrowserWindow({
      width: 420, height: 640, minWidth: 380, minHeight: 520, maxWidth: 620,
      title: 'Заливка', titleBarStyle: 'hiddenInset', fullscreenable: false,
      // На Mac сквозь окно виден размытый рабочий стол; active — и тогда, когда вы работаете в Chrome рядом
      ...(process.platform === 'darwin' ? { vibrancy: 'under-window', visualEffectState: 'active', backgroundColor: '#00000000' }
        : { backgroundColor: '#1d1e20' }),
      webPreferences: { preload: file('preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
        spellcheck: false, devTools: !app.isPackaged },
    });
    win.loadFile(file('index.html'));
    // Красная кнопка прячет окно, работа продолжается. Выход: Cmd+Q
    win.on('close', (e) => {
      if (quitting || process.platform !== 'darwin') return;
      e.preventDefault();
      win.hide();
    });
  }

  const report = async (what) => {
    try {
      shell.showItemInFolder(await what());
    } catch (e) {
      dialog.showErrorBox('Снимок не сделан', e.message);
    }
  };

  app.on('second-instance', show);
  app.on('activate', show);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', async (e) => {
    if (quitting) return;
    e.preventDefault();
    if (engine.running && !(await confirm('Остановить работу и выйти?', 'Незаконченные вещи не сохранятся.', 'Выйти'))) return;
    quitting = true;
    await engine.close();
    app.quit();
  });

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'; // подложка окна остаётся тёмной и при светлой теме Mac
    session.defaultSession.setPermissionRequestHandler((_, __, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    // Окну интернет не нужен: фото приходят от программы
    session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|data|devtools):/.test(d.url) }));
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Заливка', submenu: [{ role: 'about', label: 'О программе' }, { type: 'separator' }, { role: 'hide', label: 'Скрыть' }, { role: 'quit', label: 'Выйти' }] },
      { label: 'Правка', submenu: [{ role: 'undo', label: 'Отменить' }, { type: 'separator' }, { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' },
        { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выбрать всё' }] },
      { label: 'Помощь', submenu: [
        { label: 'Снимок открытых страниц', click: () => report(() => engine.snapshot()) },
        { label: 'Папка с отчётами', click: () => shell.openPath(home) }] },
    ]));
    if (process.platform === 'darwin') {
      tray = new Tray(nativeImage.createFromPath(file('trayTemplate.png')));
      tray.setToolTip('Заливка');
      tray.on('click', show);
    }
    show();
  });
  return engine;
}
