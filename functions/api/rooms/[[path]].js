// Rooms are run by the Worker in rooms/, reached through a private link between the two
// (see [[services]] in wrangler.toml), so they share this site's address.
export const onRequest = ({ env, request }) => env.ROOMS.fetch(request);
