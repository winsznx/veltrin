Veltrin runs an MCP server, so Claude, ChatGPT and other AI assistants can search these docs and read live vaults, receipts and contract addresses while they answer you. You add it once, then ask in plain words.

The server is read only. It can't sign anything, so it can't move money or change a vault, and it needs no sign-in.

## The server

| Setting | Value |
|---|---|
| URL | `https://api.veltrin.xyz/mcp` |
| Transport | Streamable HTTP |
| Authentication | None |
| Access | Read only |

MCP, the Model Context Protocol, is the open standard assistants use to connect to outside tools and data. Everything Veltrin's server returns is public already: these docs, the API's readings of testnet vaults, and receipts for IDs you give it. Testnet only, like the rest of Veltrin. See [Chains and testnet](/docs/chains-and-testnet).

## Tools

| Tool | Takes | Returns |
|---|---|---|
| `search` | `query`, the words to look for | Up to 8 docs sections that match, ranked, each with an `id`, title, URL and snippet |
| `fetch` | `id`, an ID from `search`, or a docs path or URL, optionally with `#section` | That page or section as Markdown, with its URL |
| `get_status` | Nothing | Whether the API, its database, Stellar's RPC and the settlement worker answer now, and what the demo payer has left today |
| `get_vault` | `vault`, a vault's contract address | The vault's position, as `position`, and its recent payments in and out, as `activity` |
| `get_receipt` | `id`, a payment ID | Its receipt: the amount, where it went, its timeline, and the transaction hash on each chain |
| `list_contracts` | Nothing | The vault and collection code hashes, and every contract Veltrin calls on Stellar and the EVM testnets, with explorer links |

`fetch` takes the same paths as the site, such as `/docs/api` or `/docs/api#rate-limits`, and IDs such as `api#rate-limits`. The live tools read through the same cached readers as the API, which [API](/docs/api) documents, so they never read the chain more often than the app does. A vault's numbers are as current as the API's last reading, so ask for them live rather than trusting a figure quoted in a page.

Every tool is marked read only. A refusal the API would give, such as an address with no vault, comes back as the tool's error with the same message.

Everything these tools read is public already: anyone with a receipt's ID can read it, and anyone who knows a vault's address can list its receipts. See [Who can see what](/docs/receipts-and-activity#who-can-see-what).

## Claude

On claude.ai and in the Claude desktop app, with a Free, Pro or Max plan:

1. Open **Customize**, then **Connectors**. The page is at `claude.ai/customize/connectors`.
2. Select **+ Add**, then **Add custom connector**.
3. Enter `https://api.veltrin.xyz/mcp` as the server URL and select **Continue**.
4. Check the name Claude filled in. Veltrin is a good one.
5. Under **Sign-in method**, choose **No sign-in**.
6. Select **Add**.
7. In a chat, select the **+** button at the lower left, open **Connectors**, and turn Veltrin on.

Free plans can add one custom connector.

On Team and Enterprise plans, an owner adds it for the organization first:

1. Open **Organization settings**, then **Connectors**.
2. Select **Add**, hover over **Custom**, then select **Web**.
3. Enter `https://api.veltrin.xyz/mcp` and select **Continue**.
4. Check the name members will see, choose **No sign-in**, and select **Add**.

Members then open **Customize**, then **Connectors**, find Veltrin and select **Connect**.

These steps follow Anthropic's help page, [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). If a menu has moved, that page has the current one.

## ChatGPT

OpenAI calls a custom MCP server a plugin now. On ChatGPT web:

1. Open **Plugins** at `chatgpt.com/plugins`.
2. Select the plus button, then **Add custom MCP server**.
3. Name it Veltrin and add a description if you like, such as "Veltrin docs and live testnet vaults".
4. Under **Connection**, enter `https://api.veltrin.xyz/mcp` as the server URL.
5. For authentication, choose **No authentication**.
6. Read the risk warning, select **I understand and want to continue**, then **Create as a plugin**.
7. Check the tools ChatGPT found. They should be the six listed above.
8. Install the plugin. In a new conversation, type `@`, pick Veltrin and ask your question.

OpenAI's help page lists custom MCP servers for Business, Enterprise and Edu workspaces on ChatGPT web, and not on mobile. In a Business workspace only admins and owners can create one. Enterprise and Edu admins can let other members do it. Some accounts still show the older path, where you turn on **Developer mode** in the settings and add the server as a connector there.

These steps follow OpenAI's help page, [Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt), and its developer guide, [Add custom MCP server](https://developers.openai.com/api/docs/guides/developer-mode).

## Claude Code and other clients

In Claude Code, run this once:

```sh
claude mcp add --transport http veltrin https://api.veltrin.xyz/mcp
```

`claude mcp list` shows whether it's connected. Any other client that supports remote MCP servers over Streamable HTTP connects with the URL alone, and needs no headers or key.

The server is stateless. It keeps nothing between requests, issues no session ID, and answers each `POST` with JSON. It doesn't offer a server-sent events stream, so a `GET` gets `405`. Browsers on any origin may call it.

Each client gets a burst of 30 requests, then 60 a minute, separate from the API's own limits. Past that it answers `429` with a `retry-after` header and a JSON-RPC error saying how many seconds to wait.

## Things to ask

- What is Veltrin, and what happens when I pay someone on Base from my vault?
- Is the Veltrin API ready right now, and how much can the demo payer still send today?
- Show me the demo vault, `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`. How much can it pay, and what's its health?
- Read receipt `8107f6fe-c8f1-4bcc-a7dd-e2673b9ba1aa`. What was sent, what arrived, and where can I check both transactions?
- Which contracts does Veltrin deploy and call, and what code hash should the vault have?
- How does the API stop someone relaying a transaction it didn't prepare?
- What are the API's rate limits, and what should my code do on a 429?

## Without MCP

If your assistant can't use MCP, give it these instead:

- [veltrin.xyz/llms.txt](https://veltrin.xyz/llms.txt), an index of every docs page for language models
- [veltrin.xyz/llms-full.txt](https://veltrin.xyz/llms-full.txt), every page in one file
- Any page as Markdown, at `/docs/<slug>.md`, such as [veltrin.xyz/docs/api.md](https://veltrin.xyz/docs/api.md)

For live numbers without MCP, point it at the API's read routes, such as `https://api.veltrin.xyz/status`, which [API](/docs/api#reads) lists.
