# Chatbot real-AI test

Asks a real AI about 75 questions in English, Hindi, Gujarati and mixed language, against invented records only.

- Needs a **new, empty, migrated, local** database with `eval_test` in its name. Any other database is refused.
- Uses the chat's own prompt, tool loop and tools, not the chat routes. The rules for real chat data are not changed: Groq stays blocked there.
- Groq is the default. Anthropic and OpenAI run only with a key, a model, prices and a spending limit; the test stops before a call that could pass the limit.
- Finished conversations are saved, so running again goes on where it stopped. Use a new `CHAT_EVAL_OUT` folder and database for a fresh run.

| Variable | |
|---|---|
| `CHAT_EVAL_DATABASE_URL` | Required |
| `CHAT_EVAL_PROVIDER` | `groq` (default), `anthropic`, `openai`, or `stub` to check the script itself (also set `CHAT_STUB_PROVIDER=true`) |
| `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | The key of that provider |
| `CHAT_EVAL_MODEL` | Required for Anthropic and OpenAI |
| `CHAT_EVAL_INPUT_PRICE`, `CHAT_EVAL_OUTPUT_PRICE` | USD per million tokens. Required for Anthropic and OpenAI |
| `CHAT_EVAL_SPEND_LIMIT_USD` | Required for Anthropic and OpenAI |
| `CHAT_EVAL_OUT` | Results folder |
| `CHAT_EVAL_FIRST` | Only the first N conversations |

```
npx vitest run --config vitest.chat-eval.config.mts
```
