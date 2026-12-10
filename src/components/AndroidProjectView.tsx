/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Code,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileCode,
  FolderGit2,
  Github,
  HelpCircle,
  Play,
  Rocket,
  Smartphone,
  Terminal,
  Usb,
  Wifi
} from 'lucide-react';
import {
  ANDROID_PROJECT_FILES,
  AndroidProjectFile,
  createAndroidProjectZip
} from '../services/androidProjectGenerator';

export const AndroidProjectView: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<'guide' | 'esp32' | 'code'>('guide');
  const [selectedFileIdx, setSelectedFileIdx] = useState<number>(0);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedCommands, setCopiedCommands] = useState<boolean>(false);
  const [copiedEsp, setCopiedEsp] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const currentFile = ANDROID_PROJECT_FILES[selectedFileIdx] || ANDROID_PROJECT_FILES[0];
  const espFileIdx = ANDROID_PROJECT_FILES.findIndex((f) => f.filename === 'esp32_kkl_wifi_bridge.ino');
  const espGuideIdx = ANDROID_PROJECT_FILES.findIndex((f) => f.filename === 'ESP32_S3_SUPERMINI_GUIDE.md');
  const espSchematicFile = ANDROID_PROJECT_FILES.find((f) => f.path === 'esp32/schematic.svg');
  const espSchematicDataUrl = espSchematicFile
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(espSchematicFile.content)}`
    : '';

  const handleDownloadZip = async () => {
    setIsDownloading(true);
    try {
      const blob = await createAndroidProjectZip();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'VAG_KW1281_Android_Project_GitHub.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(`Ошибка создания архива: ${e.message}`);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(currentFile.content);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyEspFirmware = () => {
    if (espFileIdx >= 0) {
      navigator.clipboard.writeText(ANDROID_PROJECT_FILES[espFileIdx].content);
      setCopiedEsp(true);
      setTimeout(() => setCopiedEsp(false), 2000);
    }
  };

  const handleOpenEspInInspector = () => {
    if (espFileIdx >= 0) {
      setSelectedFileIdx(espFileIdx);
      setActiveSubTab('code');
    }
  };

  const handleOpenEspGuideInInspector = () => {
    if (espGuideIdx >= 0) {
      setSelectedFileIdx(espGuideIdx);
      setActiveSubTab('code');
    }
  };

  const gitPushScript = `# 1. Распакуйте скачанный zip-архив и перейдите в папку
cd VAG_KW1281_Android_Project_GitHub

# 2. Инициализируйте репозиторий git
git init
git add .
git commit -m "Initial commit for KW1281 Android Diag"

# 3. Подключите ваш созданный репозиторий на GitHub
git branch -M main
git remote add origin https://github.com/ВАШ_ЛОГИН/kw1281-vento-android.git

# 4. Отправьте код — GitHub Actions соберёт APK автоматически!
git push -u origin main`;

  const handleCopyGitCommands = () => {
    navigator.clipboard.writeText(gitPushScript);
    setCopiedCommands(true);
    setTimeout(() => setCopiedCommands(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
            <Github className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <span>Сборка APK в облаке GitHub Actions</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 font-mono">
                Без Android Studio
              </span>
            </h2>
            <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
              Вам не нужно устанавливать тяжёлую Android Studio (5+ ГБ) на свой
              компьютер: виртуальный сервер GitHub сам скомпилирует готовый
              установочный <strong>.apk</strong> за ~1.5 минуты и выдаст ссылку на
              скачивание!
            </p>
          </div>
        </div>

        <button
          onClick={handleDownloadZip}
          disabled={isDownloading}
          className="w-full md:w-auto px-4 py-2.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center gap-2 shadow-sm transition-all shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>{isDownloading ? 'Формирование архива...' : 'Скачать готовый ZIP для GitHub'}</span>
        </button>
      </div>

      {/* Sub-Tabs: Guide vs ESP32 Wi-Fi Schematic vs Code Inspector */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-2">
        <button
          onClick={() => setActiveSubTab('guide')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
            activeSubTab === 'guide'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Rocket className="w-3.5 h-3.5" />
          <span>Сборка APK (GitHub)</span>
        </button>

        <button
          onClick={() => setActiveSubTab('esp32')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
            activeSubTab === 'esp32'
              ? 'bg-teal-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Wifi className="w-3.5 h-3.5" />
          <span>ESP32-S3 Wi-Fi (Схема и сборка)</span>
        </button>

        <button
          onClick={() => setActiveSubTab('code')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
            activeSubTab === 'code'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Code className="w-3.5 h-3.5" />
          <span>Файлы проекта ({ANDROID_PROJECT_FILES.length})</span>
        </button>
      </div>

      {/* VIEW 1: STEP-BY-STEP GITHUB ACTIONS GUIDE */}
      {activeSubTab === 'guide' && (
        <div className="space-y-4">
          {/* Step Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Step 1 */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-mono font-bold text-blue-400 px-2 py-0.5 rounded bg-blue-950 border border-blue-900">
                    ШАГ 1
                  </span>
                  <FolderGit2 className="w-4 h-4 text-slate-500" />
                </div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Создайте новый репозиторий на GitHub
                </h4>
                <ol className="list-decimal list-inside text-xs text-slate-300 mt-2 space-y-1 leading-relaxed">
                  <li>Зайдите на сайт <strong>github.com</strong> и войдите в свой аккаунт.</li>
                  <li>Нажмите зелёную кнопку <strong>«New»</strong> (Создать репозиторий).</li>
                  <li>В поле <em>Repository name</em> укажите, например, <code>kw1281-vento-android</code>.</li>
                  <li>Оставьте тип <strong>Public</strong> (или Private) и нажмите <strong>«Create repository»</strong>.</li>
                </ol>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 text-[11px] text-slate-400">
                Репозиторий готов к приёму файлов проекта.
              </div>
            </div>

            {/* Step 2 */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-mono font-bold text-blue-400 px-2 py-0.5 rounded bg-blue-950 border border-blue-900">
                    ШАГ 2
                  </span>
                  <Download className="w-4 h-4 text-slate-500" />
                </div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Загрузите файлы проекта (с папкой .github)
                </h4>
                <div className="text-xs text-slate-300 mt-2 space-y-2 leading-relaxed">
                  <p>
                    <strong>Вариант А (через браузер):</strong> Распакуйте скачанный ZIP, нажмите на GitHub кнопку <strong>«Upload files»</strong>, перетащите все файлы и нажмите <em>Commit changes</em>.
                  </p>
                  <p>
                    <strong>Вариант Б (через консоль Git):</strong> выполните 4 быстрые команды (скопируйте блок ниже).
                  </p>
                </div>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 text-[11px] text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Архив уже содержит готовый файл .github/workflows/build-apk.yml!</span>
              </div>
            </div>

            {/* Step 3 */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-mono font-bold text-blue-400 px-2 py-0.5 rounded bg-blue-950 border border-blue-900">
                    ШАГ 3
                  </span>
                  <Play className="w-4 h-4 text-slate-500" />
                </div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Автоматическая сборка в разделе «Actions»
                </h4>
                <ol className="list-decimal list-inside text-xs text-slate-300 mt-2 space-y-1 leading-relaxed">
                  <li>Откройте вкладку <strong>«Actions»</strong> вверху вашего репозитория.</li>
                  <li>Воркфлоу <strong>«Build Android APK &amp; ESP32-S3 Firmware»</strong> запустится сам при <code>git push</code>.</li>
                  <li>Также можно нажать <em>Run workflow</em> для ручного запуска в любой момент.</li>
                </ol>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 text-[11px] text-slate-400">
                Параллельно собирает Android APK и прошивку <code>.bin</code> для ESP32-S3 SuperMini.
              </div>
            </div>

            {/* Step 4 */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-mono font-bold text-emerald-400 px-2 py-0.5 rounded bg-emerald-950 border border-emerald-900">
                    ШАГ 4 — ГОТОВО!
                  </span>
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Скачивание APK и прошивки ESP32 (.bin)
                </h4>
                <ol className="list-decimal list-inside text-xs text-slate-300 mt-2 space-y-1 leading-relaxed">
                  <li>Когда сборка завершится зелёной галочкой ✅, кликните на неё.</li>
                  <li>Прокрутите вниз до блока <strong>«Artifacts»</strong>.</li>
                  <li><strong>vento-kw1281-debug.apk</strong> — прямая ссылка на установочный APK для телефона/магнитолы.</li>
                  <li><strong>esp32_kkl_wifi_bridge.ino.merged.bin</strong> — прямой единый файл прошивки для SuperMini (адрес <code>0x0</code>).</li>
                  <li><strong>esp32-s3-supermini-kkl-bin</strong> — архив со всеми раздельными <code>.bin</code> и <code>FLASH_INFO.txt</code>.</li>
                </ol>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 text-[11px] text-blue-300">
                APK и бинарники ESP32 собираются в облаке автоматически — без локальной Android Studio и Arduino IDE!
              </div>
            </div>
          </div>

          {/* ESP32-S3 SuperMini Wi-Fi Bridge Info Card */}
          <div className="bg-slate-900 border border-teal-800/70 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-teal-500/10 border border-teal-500/30 flex items-center justify-center text-teal-400 shrink-0">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-100">
                    Беспроводной мост Wi-Fi на ESP32-S3 SuperMini + USB KKL кабель
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Подключайте USB KKL кабель (FT232 / CH340 / CP2102) к порту USB-C платы ESP32-S3 SuperMini через OTG Y-кабель или DC-DC +5В, а диагностику ведите по Wi-Fi.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={handleCopyEspFirmware}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  {copiedEsp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedEsp ? 'Скетч скопирован!' : 'Копировать .ino'}</span>
                </button>
                <button
                  onClick={handleOpenEspGuideInInspector}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Инструкция SuperMini</span>
                </button>
                <button
                  onClick={handleOpenEspInInspector}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Открыть код</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-teal-300 block mb-1">1. Схема SuperMini</strong>
                <span className="text-slate-400">
                  USB-C OTG Y-кабель (+5В от прикуривателя/DC-DC) → порт USB-C на ESP32-S3 SuperMini + KKL кабель.
                </span>
              </div>
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-teal-300 block mb-1">2. Прошивка (BOOT + RST)</strong>
                <span className="text-slate-400">
                  <code>ESP32S3 Dev Module</code>, Flash <code>4MB</code>, PSRAM <code>Disabled</code>, USB Mode <code>Hardware CDC and JTAG</code>, CDC On Boot <code>Disabled</code>.
                </span>
              </div>
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-teal-300 block mb-1">3. Wi-Fi в приложении</strong>
                <span className="text-slate-400">
                  Сеть <code>VENTO-KKL-WIFI</code> (пароль <code>ventokkl</code>), затем шестерёнка вверху справа → <code>WI-FI (ESP32)</code> → <code>192.168.4.1:3333</code>.
                </span>
              </div>
            </div>
          </div>

          {/* Quick Git Terminal Commands Snippet */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-blue-400" />
                <h4 className="text-xs sm:text-sm font-semibold text-slate-200">
                  Команды для отправки проекта на GitHub через терминал:
                </h4>
              </div>
              <button
                onClick={handleCopyGitCommands}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1.5 transition-colors"
              >
                {copiedCommands ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCommands ? 'Скопировано!' : 'Копировать команды'}</span>
              </button>
            </div>
            <div className="bg-slate-950 p-3 rounded-lg border border-slate-800/80 font-mono text-xs text-blue-300 overflow-x-auto leading-relaxed">
              <pre>{gitPushScript}</pre>
            </div>
          </div>

          {/* Explanation of the GitHub Actions Workflow */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-xs text-slate-300 space-y-2">
            <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Code className="w-4 h-4 text-purple-400" />
              <span>Что делает файл .github/workflows/build-apk.yml:</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-slate-100 block mb-1">1. Сборка Android APK</strong>
                <p className="text-slate-400 text-[11px]">
                  На Ubuntu + JDK 17 запускает <code>gradle assembleDebug</code> и выгружает <code>app-debug.apk</code>.
                </p>
              </div>
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-slate-100 block mb-1">2. Сборка ESP32-S3 (.bin)</strong>
                <p className="text-slate-400 text-[11px]">
                  Через <code>arduino-cli</code> и ядро <code>esp32:esp32</code> компилирует скетч под параметры SuperMini (<code>4MB</code>, <code>hwcdc</code>, <code>CDCOnBoot=default</code>).
                </p>
              </div>
              <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <strong className="text-slate-100 block mb-1">3. Прямые ссылки в Artifacts</strong>
                <p className="text-slate-400 text-[11px]">
                  Выгружает готовые <code>vento-kw1281-debug.apk</code>, <code>.merged.bin</code> (без распаковки) и архив <code>esp32-s3-supermini-kkl-bin</code>.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: ESP32-S3 SUPERMINI WI-FI SCHEMATIC & ASSEMBLY GUIDE */}
      {activeSubTab === 'esp32' && (
        <div className="space-y-4">
          <div className="bg-slate-900 border border-teal-800/70 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-teal-400" />
                  <span>ESP32-S3 SuperMini: прошивка, схема и методика сборки (папка esp32/)</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Полная инструкция сохранена в проекте в файле <code>esp32/ESP32_S3_SUPERMINI_GUIDE.md</code> и внутри скачиваемого ZIP-архива.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={handleCopyEspFirmware}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  {copiedEsp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedEsp ? 'Скетч скопирован!' : 'Копировать .ino'}</span>
                </button>
                <button
                  onClick={handleOpenEspGuideInInspector}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Открыть руководство (.md)</span>
                </button>
                <button
                  onClick={handleOpenEspInInspector}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Открыть код (.ino)</span>
                </button>
              </div>
            </div>

            {espSchematicDataUrl && (
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-x-auto">
                <img
                  src={espSchematicDataUrl}
                  alt="Схема подключения ESP32-S3 SuperMini к USB KKL и OBD-II VW Vento"
                  className="w-full max-w-4xl mx-auto h-auto rounded-lg"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
              <h4 className="text-sm font-bold text-slate-100">Особенности подключения ESP32-S3 SuperMini</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-1.5 pr-2">Линия USB-A (KKL)</th>
                      <th className="py-1.5 pr-2">Куда на SuperMini</th>
                      <th className="py-1.5">Назначение</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-slate-200 font-mono">
                    <tr>
                      <td className="py-1.5 pr-2 text-rose-400">Pin 1 (+5V)</td>
                      <td className="py-1.5 pr-2">+5В (Y-кабель / DC-DC)</td>
                      <td className="py-1.5 font-sans text-slate-300">Питание FT232/CH340 и пина 5V платы</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2 text-slate-100">Pin 2 (D-)</td>
                      <td className="py-1.5 pr-2 text-blue-300">USB-C (GPIO19)</td>
                      <td className="py-1.5 font-sans text-slate-300">Только через разъём USB-C OTG!</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2 text-emerald-400">Pin 3 (D+)</td>
                      <td className="py-1.5 pr-2 text-blue-300">USB-C (GPIO20)</td>
                      <td className="py-1.5 font-sans text-slate-300">Только через разъём USB-C OTG!</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-2 text-slate-400">Pin 4 (GND)</td>
                      <td className="py-1.5 pr-2">GND</td>
                      <td className="py-1.5 font-sans text-slate-300">Общая земля с авто и DC-DC</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-amber-300 pt-1">
                ⚠️ На SuperMini пины GPIO19/20 не выведены на боковые гребёнки, а защитный диод блокирует 5В с пина 5V наружу. Используйте USB-C OTG Y-кабель с доп. питанием или инжектируйте +5В от DC-DC на VBUS!
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2 text-xs text-slate-300">
              <h4 className="text-sm font-bold text-slate-100">Методика прошивки SuperMini в Arduino IDE</h4>
              <ul className="list-disc list-inside space-y-1.5 leading-relaxed">
                <li><strong>Вход в загрузчик:</strong> зажмите <code>BOOT</code>, нажмите <code>RST</code>, отпустите <code>BOOT</code> — появится COM-порт.</li>
                <li>Плата: <code>ESP32S3 Dev Module</code> | Flash Size: <strong><code>4MB (32Mb)</code></strong> | PSRAM: <strong><code>Disabled</code></strong>.</li>
                <li>USB Mode: <strong><code>Hardware CDC and JTAG</code></strong> | USB CDC On Boot: <strong><code>Disabled</code></strong>.</li>
                <li>После прошивки нажмите <code>RST</code>; отладочный лог доступен на UART0 (<code>GPIO43 TX / 44 RX</code>).</li>
                <li>Wi-Fi точка: <code>VENTO-KKL-WIFI</code>, пароль <code>ventokkl</code>, в приложении (⚙) адрес <code>192.168.4.1:3333</code>.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: CODE & FILES INSPECTOR */}
      {activeSubTab === 'code' && (
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
            {/* File Tabs */}
            <div className="bg-slate-950 p-2 border-b border-slate-800 flex items-center justify-between gap-2 overflow-x-auto">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {ANDROID_PROJECT_FILES.map((file, idx) => (
                  <button
                    key={file.path}
                    onClick={() => setSelectedFileIdx(idx)}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono whitespace-nowrap flex items-center gap-1.5 transition-all ${
                      selectedFileIdx === idx
                        ? 'bg-blue-600 text-white shadow-sm font-semibold'
                        : 'text-slate-400 hover:text-slate-200 bg-slate-900/60 border border-slate-800/70'
                    }`}
                  >
                    <FileCode className="w-3.5 h-3.5" />
                    <span>{file.filename}</span>
                  </button>
                ))}
              </div>

              <button
                onClick={handleCopyCode}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1.5 shrink-0 transition-colors"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Скопировано!' : 'Копировать'}</span>
              </button>
            </div>

            {/* File Path & Description Bar */}
            <div className="px-4 py-2 bg-slate-900/90 border-b border-slate-800/80 flex items-center justify-between text-xs">
              <span className="font-mono text-blue-400">{currentFile.path}</span>
              <span className="text-slate-400 text-[11px] hidden sm:inline">
                {currentFile.description}
              </span>
            </div>

            {/* Code Content */}
            <div className="p-4 bg-slate-950 overflow-x-auto text-xs font-mono text-slate-300 max-h-[500px] overflow-y-auto leading-relaxed">
              <pre>
                <code>{currentFile.content}</code>
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
