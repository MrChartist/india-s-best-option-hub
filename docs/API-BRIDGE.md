# Use the API Bridge with Option Hub

The [Mr. Chartist API Bridge](https://github.com/MrChartist/Api-Bridge) is a separate, free and open-source program that runs on your computer. It logs in to your broker accounts and shares that one connection with all your tools. Option Hub can be one of them.

Use it when you already run the Bridge, or when you want Option Hub, Excel, AmiBroker and your scripts to share one broker login and one request limit. If you only use Option Hub, adding your broker's keys in **Broker settings** is simpler.

## Connect it

1. Start the Bridge and connect a broker in it ([Bridge quickstart](https://github.com/MrChartist/Api-Bridge/blob/main/docs/guides/quickstart.md)).
2. Start Option Hub and open **Broker settings**.
3. In the **API Bridge** card, click **Connect**.

That is all when both run on the same computer: the address is already filled in and no key is needed. Option Hub reads a real price first, and saves the connection only if that works.

If you set the Bridge to ask for a key, create a read-only one and paste it into the card:

```bash
npm run bridge -- keys create --label option-hub --scope read
```

## What comes through the Bridge

| In Option Hub | Through the Bridge |
|---|---|
| Option chain, for indices and stocks | Yes, refreshed by polling |
| Pages that compare expiries (volatility, GEX and others) | Yes, up to 8 expiries at a time |
| Expiry list | Yes |
| Charts | Yes, then Dhan or Yahoo if the Bridge has no candles |
| Live index prices and India VIX | Yes, streamed, when no Dhan keys are saved |
| Index prices when NSE is blocked | Yes |
| Tick-by-tick prices on option strikes | No, Dhan only |
| Futures page, F&O screener quotes | No, Dhan or NSE |
| Snapshot recorder, background alerts, server-side risk exits | No, they use Dhan or NSE |
| Portfolio | No |
| Orders | **No.** Option Hub never sends an order through the Bridge |

Anything that comes from the Bridge is labelled **API Bridge**. When the Bridge is off, Option Hub falls back to Dhan or NSE and the label changes to match.

## What it will not show you

- **Demo prices.** A new Bridge starts in demo mode with made-up prices. Option Hub refuses them, so a sample can never look like the market. Connect a broker in the Bridge first.
- **Old prices as live.** If the Bridge marks an answer as stale, delayed or end of day, Option Hub shows it as last saved, with its real time.
- **Free backup sources.** Option Hub asks the Bridge for your broker's own data only.

## Safety

- The connection is read only. Option Hub calls six fixed read addresses on the Bridge and one price stream.
- Option Hub's proxy connects only to a Bridge on the same computer. To allow another machine, list its host name in `API_BRIDGE_ALLOWED_HOSTS` in `.env`.
- The Bridge trusts programs on its own computer without a key, and Option Hub's proxy is one of them. So the proxy serves Bridge data only to browsers on this computer, or on the networks in `PROXY_TRUSTED_NETS`.
- The address and key are stored like every other broker key: for this browser session, or encrypted with your passphrase.

## If it does not connect

| Message | What to do |
|---|---|
| Not answering | Start the Bridge, and check that its dashboard opens at the same address |
| Demo mode | Connect a broker in the Bridge |
| No broker is connected | Add an account in the Bridge |
| Session has ended | Log in to your broker again in the Bridge |
| Needs a valid key | Create a read-only key in the Bridge and paste it in the card |
| Not this computer | Use the address `http://127.0.0.1:4300`, or allow the host as described above |

## Current limits

- Tested against the Bridge's own API with recorded and sample data. It has **not** been checked with a live broker account yet, so compare the numbers with your broker before you rely on them.
- The desktop app's built-in proxy does not support the Bridge yet. Use Option Hub in your browser.
- Not tested with Option Hub or the Bridge running in Docker.

## Why two programs

They stay separate on purpose. The Bridge is licensed under AGPL-3.0 and Option Hub under the [Option Hub Personal Use Licence](../LICENSE), so their code is not mixed: Option Hub only calls the Bridge's public API. You can update, replace or remove either one without touching the other.

For developers: the adapter is `server/brokers/apibridge.mjs`, the price stream is `server/lib/bridgeIndexRelay.mjs`, and the settings card is `src/components/broker-settings/ApiBridgeCard.tsx`.
