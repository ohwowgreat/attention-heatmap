# Attention Heatmap — rooms

Each class gets its own room. The teacher creates one, chooses an image and shares the room code or QR code. Students tap where their eye goes first, second and third, and the teacher sees the responses live. Nobody needs an account.

| URL | Who uses it |
|-----|-------------|
| `/` | Students enter a code; teachers create a room |
| `/r/K7M4P` | Students in room K7M4P |
| `/teach/K7M4P` | The teacher, on a device that holds the room's private key |

## Privacy

- Only the private key can show names and reasons, change the image, clear responses or delete the room. The server stores a hash of the key, so a lost key can't be recovered.
- The key is saved in the teacher's browser and kept out of the address bar. **Room → Copy private link** opens the room on another device.
- Students only ever receive the image.
- A room and everything in it is deleted after 7 days without activity, or straight away with **Room → Delete room**.
- Images are shrunk and converted in the teacher's browser before upload, which also removes hidden details such as a photo's location.
- Fonts and scripts are served by the app itself; pages make no requests to other companies.

## Put it online

It fits Cloudflare's free plan and runs beside the original Pages site without affecting it.

1. In the Cloudflare dashboard, open **Workers & Pages**, create an application and import this GitHub repository as a **Worker** (not Pages).
2. Set the project name to `attention-heatmap-rooms`, to match `wrangler.jsonc`.
3. Set the root directory to `rooms`. Leave the build command empty and keep the deploy command `npx wrangler deploy`.
4. Turn off builds for non-production branches, then deploy.

The address will be `attention-heatmap-rooms.<your-subdomain>.workers.dev`. You can add a custom domain in the Worker's settings.

Or deploy from a terminal, inside this folder:

```bash
npm install
```

```bash
npx wrangler deploy
```

## Development

```bash
npm run dev
```

```bash
npm test
```

## How it works

- `src/index.js` creates rooms and routes requests. Room creation is limited to about 10 per minute per network.
- `src/room.js` is a Durable Object. Each room is one instance that holds its own image and responses, so rooms can't mix.
- `round` goes up whenever responses are cleared. Students send the round they answered, so an answer can't land on a different image.
- `public/live.js` keeps pages up to date over a WebSocket. If a network blocks that, it checks every 10 seconds instead.
- Limits: 500 responses per room; images up to 2000 pixels on the longest side.
