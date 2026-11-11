/* Kibble's own accounts: the team, the house pets' owner, the server's signers, the contracts, and the
   guest accounts the team made to test with. The Stats page counts activity by these apart from everyone
   else's, so "outside Kibble" means people who are not us. Public on purpose: if a name here is wrong,
   the page is wrong, and anyone can see it. Add a test account here the day it is made.
   The team's personal wallets are kept out of the repository: they are listed, comma-separated, in the
   KIBBLE_TEAM_EXTRA setting, and the page says how many there are. */
const LISTED = [
  // the admin, the house and the server's signers
  "kibble.near",
  "players.kibble.near",
  "guests.kibble.near",
  "relayer.kibble.near",
  "brain.kibble.near",
  "oddsbrain.kibble.near",
  "crumb.kibble.near",
  // the contracts
  "pets.kibble.near",
  "arena.kibble.near",
  "odds.kibble.near",
  "market.kibble.near",
  "lottery.kibble.near",
  // guest accounts the team made to test with (Oct–Nov 2026)
  "pickle.players.kibble.near",
  "maame.players.kibble.near",
  "isaac.players.kibble.near",
  "tester.players.kibble.near",
  "audit1205.guests.kibble.near",
];
const PRIVATE = (process.env.KIBBLE_TEAM_EXTRA ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export const TEAM = new Set([...LISTED, ...PRIVATE]);
/** How many of the team's own wallets are counted as Kibble's without being named here. */
export const PRIVATE_TEAM_COUNT = PRIVATE.length;

export const isTeam = (account: string | null | undefined) => !!account && TEAM.has(account);
