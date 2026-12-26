# Rooms

The Worker behind Attention Heatmap's optional rooms. It has no pages and no public address; the main site passes `/api/rooms` requests to it. See the [main README](../README.md) for what rooms do and how to deploy.

- `src/index.js` creates rooms and routes requests. Room creation is limited to about 10 per minute per network.
- `src/room.js` is a Durable Object. Each room is one instance that holds its own image and responses, so rooms can't mix.
- `round` goes up whenever responses are cleared. Students send the round they answered, so an answer can't land on a different image.
- Pages stay up to date over a WebSocket. If a network blocks that, they check every 10 seconds instead.
- Limits: 500 responses per room; images up to 4 MB.

```bash
npm install
```

```bash
npm test
```

To try rooms in a browser, run `npm run dev` in the main folder.
