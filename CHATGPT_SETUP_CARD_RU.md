# Карточка запуска `aiboom AI Studio` в ChatGPT Store (за 3 минуты · `$0`)

*Инструкция для Ильи простым языком: как вывести наш официальный ассистент `aiboom AI Studio` в мировой каталог ChatGPT Store (`300M+` пользователей в неделю) — наш ответ на плагин CapCut, полностью бесплатно и без единого дополнительного сервера.*

---

## Что нужно заранее (уже готово в этой папке)
- **Иконка «Объектив REC» (`512×512 PNG`):** `assets/aiboom-rec-lens-512.png`
- **Инструкция для ИИ-режиссёра:** `gpt-instructions.md`
- **Тексты карточки и 4 стартовые кнопки:** `GPT_STORE_LISTING.md`
- **Схема живых цен и калькулятора (`OpenAPI 3.1`):** `openapi-aiboom-gpt.yaml`
- **Политика конфиденциальности (живая, `HTTP 200`):** `https://aiboom.ai/privacy`
- **Бюджет на публикацию:** **`$0`** *(входит в обычную подписку ChatGPT Plus/Pro)*

---

## Шаг 1 · Создать карточку GPT (1 минута)
1. Открой в браузере **https://chatgpt.com/gpts/editor**.
2. Вверху переключись на вкладку **Configure** *(Настроить)*.
3. Нажми на круглую иконку вверху → **Upload Photo** → выбери файл:
   `assets/aiboom-rec-lens-512.png` *(наш официальный логотип «Объектив REC»)*.
4. Заполни поля копированием из `GPT_STORE_LISTING.md`:
   - **Name:** `aiboom AI Studio`
   - **Description:** скопируй строку из раздела **Short Description / Subtitle**.
   - **Instructions:** скопируй весь текст файла `gpt-instructions.md`.
   - **Conversation starters:** вставь все 4 готовые стартовые фразы.
5. В блоке **Capabilities** *(Возможности)*:
   - Включи только **Canvas** *(удобно править длинные сценарии 60–120 сек)*.
   - Выключи **Web Search**, **Image Generation** и **Code Interpreter** *(чтобы ChatGPT брал живые цены строго с `aiboom.ai` и отправлял пользователей рендерить в наши 59 моделей)*.

---

## Шаг 2 · Подключить живой каталог 59 моделей и калькулятор (1 минута)
1. Прокрути вниз до блока **Actions** и нажми **Create new action**.
2. В поле **Authentication** оставь **`None`** *(открытый живой каталог и точная смета `aiboom.ai` работают без ключей)*.
3. В большое поле **Schema** вставь целиком содержимое файла **`openapi-aiboom-gpt.yaml`**.
   - Сразу ниже появятся 4 живых действия: `getWholesaleCatalog`, `quoteGeneration`, `getPlansAndWalletStatus`, `getMcpTools`.
4. В поле **Privacy policy** вставь:
   `https://aiboom.ai/privacy`
5. Нажми кнопку **Test** напротив `getWholesaleCatalog` → должна прийти зелёная галочка и все 59 живых моделей `aiboom.ai`.

---

## Шаг 3 · Опубликовать в мировой GPT Store (1 минута)
1. В правом верхнем углу нажми **Create** *(или **Update**)*.
2. Выбери видимость: **GPT Store** *(доступно всем в мире)*.
3. Выбери категорию: **Productivity**.
4. *(Один раз для красивой подписи `By aiboom.ai`)* В профиле автора (**Builder Profile**) привяжи домен `aiboom.ai` через короткую TXT-запись в Cloudflare DNS (команда сделает это за 30 секунд, когда пришлёшь код из ChatGPT).
5. Нажми **Save** — официальный GPT `aiboom AI Studio` сразу появляется в поиске ChatGPT Store!

---

## Бонус · Прямая генерация видео и фото прямо внутри ChatGPT (уже работает!)

У нас на `https://aiboom.ai/mcp` **уже вживую запущен сервер MCP + OAuth 2.1** (авто-регистрация и безопасный вход в 1 клик без копирования токенов):

1. **Через встроенный MCP-коннектор ChatGPT (без доп. серверов, `$0`):**
   - Открой в ChatGPT: **Settings → Connectors / Apps → Add custom MCP server**.
   - Вставь адрес: **`https://aiboom.ai/mcp`**.
   - Выбери авторизацию **OAuth** → ChatGPT сам найдёт `/.well-known/oauth-authorization-server`, откроет окно входа на `aiboom.ai` и подключит 4 живых инструмента: `catalog`, `quote`, `start`, `status` *(с обязательным подтверждением цены перед тратой кредитов и отзывом доступа в 1 клик в кабинете `aiboom → MCP`)*.

2. **Если позже захотим запуск генерации прямо внутри Custom GPT Actions (бесплатный тариф Cloudflare Workers):**
   - В папке `worker/` уже собран и протестирован лёгкий переходник `REST ↔ MCP` (`worker/src/index.js` + `worker/openapi-aiboom-rest-adapter.yaml`), где кнопка запуска `start` помечена обязательным окном подтверждения ChatGPT (`x-openai-isConsequential: true`).
   - Выкладка в Cloudflare Workers (бесплатно до 100 000 запросов в сутки) — одна команда `npx wrangler deploy` в папке `worker/` по твоему «ок».

---

## Что увидят пользователи ChatGPT
- **Режиссёр мини-фильмов 60–120 сек:** анти-пластиковые промпты и раскадровка с зацепкой `0–2 сек` и продолжением «Часть 2».
- **Живой подбор из 59 моделей:** `Kling 4.5`, `Vivix W1.2`, `HappyWan`, `MAGI-2`, `Seedance 2.5`, `Nano Banana 3`, `FLUX 3.1`, `Ideogram V3`, `Suno V6`, `Seed Audio 1.5`, `4K Upscale`.
- **Честный оффер `aiboom.ai`:** **`$9/mo Wholesale Club`** (на 60–80% дешевле Higgsfield и Runway, 59 ИИ-моделей, вечный USD-кошелёк, 100% автовозврат при сбое, **45 бесплатных кредитов** при входе через Google / Apple / Telegram / телефон).
