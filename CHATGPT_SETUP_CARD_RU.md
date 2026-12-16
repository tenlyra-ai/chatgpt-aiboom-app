# Карточка запуска `aiboom AI Studio` в ChatGPT Plugins / MCP Directory (2026 · `$0`)

*Инструкция для Ильи простым языком: OpenAI закрыл старый редактор Custom GPTs (`chatgpt.com/gpts/editor` больше не доступен для создания и правки) и перевёл весь каталог на **единый ChatGPT + Codex Plugins Directory** (`chatgpt.com/plugins` / `platform.openai.com/plugins`) через загрузку готового `.zip`-архива плагина + удалённый MCP-сервер.*

*Наш боевой удалённый MCP-сервер **`https://aiboom.ai/mcp`** (Streamable HTTP + OAuth 2.1 PKCE + Dynamic Client Registration + 4 живых инструмента `catalog`, `quote`, `start`, `status`) **уже работает вживую**!*

---

## Что уже собрано и готово к загрузке
- **Готовый ZIP-архив плагина для OpenAI (формат Agent Plugins 1.0):** `dist/chatgpt-aiboom-plugin.zip`
  - Пересобрать с нуля в 1 команду: `npm run build:zip`
  - Внутри архива (строго в корне, без лишних файлов и секретов):
    - `plugin.json` — манифест (`aiboom AI Studio`, категория `Creativity`, переводы `EN / RU / PT / ES`, 3 стартовых промпта, ссылки `privacy` / `terms`, 5 позитивных + 3 негативных тест-кейса для ревью OpenAI)
    - `mcp.json` — подключение к `https://aiboom.ai/mcp` (`streamable-http` + OAuth 2.1 DCR)
    - `LICENSE` — лицензия MIT
    - `assets/aiboom-rec-lens-512.png` — официальная квадратная иконка «Объектив REC» (`512×512 PNG`)
    - `skills/aiboom-studio/SKILL.md` — сценарист анти-пластиковых мини-фильмов 60–120 сек + строгий поток `catalog → quote → подтверждение → start → status`
    - `skills/get-started/SKILL.md` — стартовый онбординг пользователя после установки плагина
- **Живые юридические ссылки (`HTTP 200`):**
  - Политика конфиденциальности: `https://aiboom.ai/privacy`
  - Условия и контакты поддержки (`support@aiboom.ai`, WhatsApp, Telegram): `https://aiboom.ai/terms` *(при появлении отдельной страницы `/support` можно переключить `supportURL` на неё)*
  - Удалённый MCP + OAuth 2.1: `https://aiboom.ai/mcp` (`/.well-known/oauth-authorization-server` и `/.well-known/oauth-protected-resource`)
- **Бюджет на публикацию:** **`$0`** *(без дополнительных серверов)*.

---

## Шаг 1 · Загрузить архив плагина `.zip` (1 минута)
1. Открой портал плагинов OpenAI: **https://platform.openai.com/plugins** *(или **https://chatgpt.com/plugins** → кнопка «Загрузить архив плагина» / **Upload new or existing plugin**)*.
2. Выбери подтверждённый **Developer identity** *(индивидуальная или бизнес-верификация в настройках организации OpenAI — под этим именем плагин появится в каталоге)*.
3. Нажми **Upload plugin** и выбери файл:
   `dist/chatgpt-aiboom-plugin.zip`
4. OpenAI автоматически проверит архив и подгрузит всё из `plugin.json` и `mcp.json`:
   - карточку `aiboom AI Studio`, логотип `aiboom-rec-lens-512.png`, переводы `EN/RU/PT/ES`;
   - 2 скилла (`aiboom-studio`, `get-started`);
   - настройки удалённого MCP-сервера `https://aiboom.ai/mcp` (OAuth 2.1 DCR, без client secret в архиве);
   - 5 позитивных и 3 негативных тест-кейса для модераторов.
5. Открой вкладку **Metadata & Skills** и убедись, что автопроверка прошла без ошибок.

---

## Шаг 2 · Подключить `https://aiboom.ai/mcp` и подтвердить домен (2 минуты)
1. На странице черновика открой вкладку **MCPs** → выбери сервер **`aiboom`** → нажми **Connect**.
2. Проверь **MCP Server URL** (`https://aiboom.ai/mcp`) и **Authentication** (`OAuth 2.1 · DCR`, URL авторизации `https://aiboom.ai/oauth/authorize`, токена `https://aiboom.ai/oauth/token`, регистрации `https://aiboom.ai/oauth/register`).
3. Скопируй токен подтверждения домена, который покажет OpenAI:
   - Команда за 1 минуту отдаст его по адресу `https://aiboom.ai/.well-known/openai-apps-challenge` *(чистый текст токена)*.
   - После этого нажми **Verify Domain** → зелёная галочка.
4. Нажми **Scan Tools** — OpenAI просканирует 4 инструмента: `catalog`, `quote`, `start`, `status`.
   - *Важно для модерации OpenAI:* на этапе финальной отправки OpenAI проверяет аннотации инструментов (`readOnlyHint`, `openWorldHint`, `destructiveHint`) и их короткие пояснения. Если сканер покажет замечания по аннотациям — нажми **Copy issues** и передай команде, поправим на сервере `aiboom.ai/mcp` без пересборки ZIP (достаточно нажать **Rescan**).

---

## Шаг 3 · Заполнить детали ревью и опубликовать в мировой каталог ChatGPT + Codex
1. Во вкладке **Metadata & Skills → Review information → Review details** добавь два поля (их по правилам OpenAI запрещено класть внутрь ZIP):
   - **Reviewer credentials:** отдельный тестовый аккаунт `aiboom.ai` с кредитами и входом **без MFA / без SMS- и Email-кодов**;
   - **Demo recording URL:** ссылка на короткое видео-демо работы инструментов `catalog → quote → подтверждение → start → status`.
2. Проверь, что все обязательные проверки зелёные, подтверди правила OpenAI и нажми **Submit for review**.
3. После письма об одобрении открой версию в портале и нажми **Publish plugin** — плагин появится в едином каталоге **ChatGPT + Codex**.

---

## Бонус · Мгновенное подключение для себя прямо сейчас (30 секунд, без ожидания ревью)
1. Открой **https://chatgpt.com/plugins**.
2. Нажми кнопку **`+`** → **Add custom MCP server**.
3. Вставь адрес: **`https://aiboom.ai/mcp`** и выбери авторизацию **OAuth**.
4. Войди в свой аккаунт `aiboom.ai` в 1 клик (PKCE `S256`, без ручного копирования токенов; отзыв доступа в 1 клик в кабинете `aiboom.ai → MCP`).

---

## Что увидят пользователи ChatGPT и Codex
- **Прямая генерация в чате (`catalog → quote → start → status`):** подбор из **59 живых моделей** (`Kling 4.5`, `Vivix W1.2`, `HappyWan`, `MAGI-2`, `Seedance 2.5`, `Nano Banana 3`, `FLUX 3.1`, `Ideogram V3`, `Suno V6`, `Seed Audio 1.5`, `4K Upscale`) с обязательным показом точной сметы до списания кредитов.
- **Режиссёр мини-фильмов 60–120 сек:** анти-пластиковые промпты и раскадровка с зацепкой `0–2 сек` и продолжением «Часть 2».
- **Честный оффер `aiboom.ai`:** **`$9/mo Wholesale Club`** (на 60–80% дешевле Higgsfield и Runway, 59 ИИ-моделей, вечный USD-кошелёк, 100% автовозврат при сбое, **45 бесплатных кредитов** при входе через Google / Apple / Telegram / телефон; 0 при входе только по Email).

---

*Примечание по старым файлам: `openapi-aiboom-gpt.yaml` и `worker/` сохранены в репозитории для совместимости и REST-интеграций, хотя создание новых Custom GPT через `chatgpt.com/gpts/editor` закрыто OpenAI.*
