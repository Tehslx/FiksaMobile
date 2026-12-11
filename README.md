# FIKSA для Android

FIKSA — приложение для записей игровых моментов. Телефонная версия показывает все видео с устройства, как галерея: плеер с клипом, скриншотом кадра и скоростью, папки, а также редактор с таймлайном и экспортом. Аккаунт общий с десктопной версией: вход по коду из письма, через Google или Discord, настройки и Premium идут вместе с аккаунтом.

Для кого: тем, кто снимает игровые моменты и хочет посмотреть, обрезать или смонтировать их прямо на телефоне.

Курсовая работа по разработке мобильных приложений, Satbayev University. Платформа: Android 10+ (minSdk 29), пакет `app.fiksa.mobile`.

## Возможности

- Вход по коду из письма, через Google и Discord. Refresh-токен хранится в Android Keystore.
- Записи и папки: все видео с телефона, удаление, папки с цветами.
- Плеер: клип по отрезку, скриншот кадра в `Pictures/FIKSA`, скорость, полноэкранный режим.
- Редактор: проекты с таймлайном, склейка, обрезка, экспорт в `Movies/FIKSA` через AndroidX Media3.
- Профиль: аккаунт, Premium по ключу, тема, язык (русский и английский), устройства, «О приложении».
- Панель администратора (для админов аккаунта).

## Скриншоты

<p>
  <img src="docs/screenshots/01-welcome.png" width="180" alt="Приветствие">
  <img src="docs/screenshots/02-records.png" width="180" alt="Записи">
  <img src="docs/screenshots/03-player.png" width="180" alt="Плеер">
  <img src="docs/screenshots/04-editor.png" width="180" alt="Редактор">
  <img src="docs/screenshots/05-about.png" width="180" alt="О приложении">
</p>

## Установка

1. Скачайте `app-release.apk` на странице [Releases](https://github.com/Tehslx/FiksaMobile/releases).
2. Откройте файл на телефоне и разрешите установку из этого источника.
3. Войдите с аккаунтом FIKSA или зарегистрируйтесь по почте.

## Авторы

- Михайлов Дэниз Ахметович (GitHub: [wardensu](https://github.com/wardensu))
- Тюменцев Иван Александрович (GitHub: [Tehslx](https://github.com/Tehslx))

## Технологии

React 19 и Vite 7 внутри WebView Capacitor 9, нативный Kotlin-плагин `FiksaPlugin` (MediaStore, Custom Tabs, Media3 Transformer), `capacitor-secure-storage-plugin`, шрифт Inter. Сервер: собственный API `https://api.fiksa.app` (Hono, PostgreSQL, Railway).

## Сборка

### Что нужно

- Node 22+, Android Studio (JDK 21 из неё, Android SDK 37, эмулятор).
- `npm install` один раз в корне репозитория: `mobile/` подключён как workspace, общий `src/` и `mobile/` берут пакеты из одного `node_modules`.
- `mobile/android/local.properties` с путём к SDK, если Android Studio его не создала:
  `sdk.dir=C:\\Users\\<you>\\AppData\\Local\\Android\\Sdk`.

### Собрать APK

```powershell
cd mobile
npm run apk
```

Готовый файл: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

Релизная сборка (`npm run apk:release`) подписывается ключом, которого в репозитории нет. Путь и пароли берутся из `~/.gradle/gradle.properties` или переменных окружения: `FIKSA_KEYSTORE`, `FIKSA_KEYSTORE_PASSWORD`, `FIKSA_KEY_ALIAS`, `FIKSA_KEY_PASSWORD`. Без них получится неподписанный APK. Файл: `mobile/android/app/build/outputs/apk/release/app-release.apk`.
Поставить на запущенный эмулятор или телефон: `adb install -r <файл>`, или `npm run run`
(сборка + установка + запуск через `cap run android`).

По умолчанию приложение ходит в `https://api.fiksa.app`. Для локального API (`api/`, `npm run dev`
на 127.0.0.1:8080; эмулятор видит его как 10.0.2.2):

```powershell
$env:VITE_FIKSA_API_URL = "http://10.0.2.2:8080"; npm run apk
```

Открытый HTTP разрешён только для 10.0.2.2, 127.0.0.1 и localhost
(`android/app/src/main/res/xml/network_security_config.xml`). С `MAIL_PROVIDER=console` код
входа печатается в консоль API.

Серверу нужны миграции `api/migrations/0006_device_kind.sql` и `0007_monthly_resets.sql`. На Railway
они применяются сами при деплое API (`npm start` сначала запускает `migrate.js`). Без 0006 телефон
считается вторым ПК и получает `hwid_mismatch`. `npm run migrate` руками не запускать: он берёт
`DATABASE_URL` из `api/.env`, а там боевая база.

### Где что

| | |
|---|---|
| `mobile/src/bridge.js` | `window.fiksaAuth` и `window.fiksaSettings` поверх API (как `preload.cjs` у десктопа). Refresh-токен — в Android Keystore (`capacitor-secure-storage-plugin`), access-токен — только в памяти. Вход через Google и Discord — как у десктопа: страница провайдера в Custom Tab, редирект ловится на порту 127.0.0.1, так что сервер и консоли Google/Discord ничего нового не требуют. |
| `mobile/src/App.jsx` | тема и язык на странице и в системных панелях, вкладки «Записи» и «Профиль» |
| `mobile/src/Auth.jsx` | экраны 01–03 и экран блокировки. Клетки кода — общий с десктопом `src/auth/useCodeCells.js` |
| `mobile/src/Records.jsx` | экран 04 и лист удаления 09 |
| `mobile/src/Player.jsx` | экран 05: плеер, полоса клипа, скриншот, скорость |
| `mobile/src/Profile.jsx` | экран 08 |
| `mobile/android/.../FiksaPlugin.kt` | видео из MediaStore (и событие `mediaChanged` при любом их изменении), превью и кадры, скриншот в `Pictures/FIKSA`, клип через Media3 Transformer в `Movies/FIKSA`, удаление, полноэкранный режим, цвет системных панелей, loopback-порт и Custom Tab для входа через Google/Discord |
| `mobile/android/.../res/drawable/ic_launcher_*.xml` | иконка и заставка — векторы из `fiksa-brand/svg/maskable-dark-v2.svg`; тот же знак — монохромный слой для тематических иконок |

Отладка страницы: `chrome://inspect` в десктопном Chrome при подключённом эмуляторе
(в debug-сборке WebView открыт для DevTools). Логи моста Capacitor выключены
(`loggingBehavior: "none"`), иначе в logcat попадали бы токены.

### Известные пределы

- Видео больше 2 ГБ: встроенный сервер Capacitor отдаёт диапазоны с `int`-длиной; плеер может не перемотать дальше.
- Клип пишется сначала в кэш, потом копируется в галерею: нужно вдвое больше места, чем весит клип.
- При частичном доступе к медиа (Android 14+) видны только выбранные файлы и созданные самим FIKSA .
