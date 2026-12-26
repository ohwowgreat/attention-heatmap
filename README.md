# Attention Heatmap

A classroom tool for seeing where students look first on an image: a poster, artwork, advertisement or any design.

The teacher chooses an image and shares a link or QR code. Students tap where their eye goes first, second and third, and can say why. The teacher sees the responses build up. Nobody needs an account.

## With or without a room

| | Without a room | In a room |
|---|---|---|
| Teacher page | `/teacher` | `/teach/K7M4P` |
| Student page | `/student` | `/r/K7M4P`, or enter the code at `/` |
| Who shares it | Everyone using the site | One class |
| Who can see answers, change the image or reset | Anyone who opens the teacher page | Only someone with the room's private key |
| Updates | Every 10 seconds | Live |
| Kept until | You change the image or reset | 7 days without activity |

Rooms are optional. **Use a room** on the teacher page creates one, and **Room → Leave this room** goes back. The two never affect each other.

### Room privacy

- The private key is saved in the teacher's browser and kept out of the address bar. **Room → Copy private link** opens the room on another device.
- The server stores only a hash of the key, so a lost key can't be recovered.
- Students only ever receive the image.

## Teacher views

- **Dots** shows every tap, numbered in order.
- **Heatmap** shows where taps gather. The image turns grey so its own colours don't affect the reading. Brightness is relative to the busiest spot.
- **Areas** circles places where at least two students looked, with the share of students for each.
- **All taps / 1st / 2nd / 3rd** filters any view.
- Select a spot or an area, or press **Reasons**, to read why students looked there first. Names stay hidden until you choose **Show names**.

**Discussion** fills the page with the image and keeps these controls at the bottom.

## How it works

- `public/` holds the pages, with no build step. `session.js` lets the same pages work with or without a room.
- `functions/api/` is the API without a room. The image and responses are stored in Cloudflare KV.
- `rooms/` is a separate Worker that runs the rooms. It has no address of its own: `functions/api/rooms/` passes requests to it through the service binding in `wrangler.toml`. See [`rooms/README.md`](rooms/README.md).
- Images are shrunk and converted to JPEG in the teacher's browser, which also removes hidden details such as a photo's location.
- Cloudflare Web Analytics counts visits, except on the teacher pages of rooms, whose private links contain the key. Everything else is served by the site itself (`public/_headers`).
- Each browser has a random id, so answering again replaces the earlier answer.

**Free plan limit:** without a room, every check by the teacher page uses one of Cloudflare KV's 1,000 free list requests per day. That is about 2¾ hours of a visible teacher page per day across the whole site. Rooms don't use KV.

## Development

```bash
npm install
```

```bash
npm run dev
```

This runs the site and the rooms Worker together at `http://localhost:8788`.

```bash
npm test
```

The rooms and the heatmap calculations have their own tests, run with `npm test` inside `rooms/`.

## Deploy

Both parts deploy from `main` on Cloudflare:

1. **The rooms Worker first**, because the site refers to it. Import the repository as a Worker named `attention-heatmap-rooms`, with root directory `rooms`, no build command and deploy command `npx wrangler deploy`.
2. **The site**, as a Pages project with output directory `public` and no build command. `wrangler.toml` sets up its KV namespace and the link to the Worker. In your own account, create a namespace with `npx wrangler kv namespace create HEATMAP_KV` and replace the ids.
