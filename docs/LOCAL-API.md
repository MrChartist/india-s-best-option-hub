# Use Option Hub's data in other tools

While Option Hub runs on your computer, Excel, your own scripts and AI assistants can read the same option data from
`http://127.0.0.1:4002/api/v1`. There is nothing else to install and no second broker login.

- **Read only.** There is no order, position or key endpoint.
- **This computer only.** Other devices are refused unless you add them to `PROXY_TRUSTED_NETS` (see `.env.example`).
- **No sample data.** When there is no real data you get an error, not a made-up number.

It uses the Dhan keys in `.env`, or those last sent by the Background alerts sync, and otherwise NSE. The other brokers in Broker
Settings are not used. It works with the browser version of Option Hub; the desktop app does not have it yet.

The quickest start is **Broker settings › Other tools**: choose what you want and copy it from there.

## Excel for Windows

```text
=NUMBERVALUE(WEBSERVICE("http://127.0.0.1:4002/api/v1/value?symbol=NIFTY&field=spot"),".")
=NUMBERVALUE(WEBSERVICE("http://127.0.0.1:4002/api/v1/value?symbol=NIFTY&strike=25000&type=CE&field=ltp"),".")
```

Excel does not refresh these by itself: press Ctrl+Alt+F9. A cell shows `#VALUE!` when there is no current price. `WEBSERVICE` does not
work in Excel for Mac or the web. For a whole chain, use **Data > From Web** with the CSV address below.

Google Sheets runs on Google's servers, so it cannot reach your computer. Download the CSV and import it.

## Scripts

```bash
curl "http://127.0.0.1:4002/api/v1/summary?symbol=NIFTY"
curl "http://127.0.0.1:4002/api/v1/option-chain?symbol=NIFTY&strikes=10&format=csv"
```

| Address | Answer | Options |
|---|---|---|
| `/api/v1/expiries` | Expiry dates | `symbol`, `format` |
| `/api/v1/summary` | Spot, ATM strike and IV, PCR, max pain, total OI | `symbol`, `expiry`, `format` |
| `/api/v1/option-chain` | Price, OI, volume, IV, bid, ask, Greeks | `symbol`, `expiry`, `strikes` (each side of ATM), `format` |
| `/api/v1/value` | One number as plain text | `symbol`, `expiry`, `field`, and `strike` with `type` (`CE` or `PE`) |

`symbol` defaults to NIFTY, `expiry` (`YYYY-MM-DD`) to the nearest one, and `format` is `json` or `csv`.

`field` is `spot`, `atmStrike`, `atmIv`, `pcr`, `maxPain`, `callOi` or `putOi`. With a strike it is `ltp`, `oi`, `oiChange`, `volume`, `iv`,
`bidPrice`, `askPrice`, `delta`, `gamma`, `theta` or `vega`.

**Before you trust a number:** `meta.readAt` is when Option Hub answered, not when the last trade happened. `meta.stale` means a saved
copy, and `meta.marketOpen` says whether the market is open. `null` (empty in CSV) means unknown. IV is the broker's or NSE's own
figure, so it can differ slightly from the app's pages. `/value` refuses saved copies.

Errors look like `{ "error": "NO_DATA", "reason": "..." }`.

## AI assistants (MCP)

An assistant gets three read-only tools: expiries, summary and option chain. Keep Option Hub running, then in its folder:

```bash
claude mcp add option-hub -- node "$PWD/server/tools/mcp.mjs"
```

For Claude Desktop, Cursor and others, add this to their MCP settings, with your own full path:

```json
{ "mcpServers": { "option-hub": { "command": "node", "args": ["/full/path/to/server/tools/mcp.mjs"] } } }
```

If the proxy uses another port, set `OPTION_HUB_URL`. What the assistant reads is sent to that assistant's provider. Its answers are not
investment advice.
