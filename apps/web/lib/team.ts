/* Kibble's own accounts: the team, the house pets' owner, the server's signers, the contracts, and the
   guest accounts the team made to test with. The Stats page counts activity by these apart from everyone
   else's, so "outside Kibble" means people who are not us. Public on purpose: if a name here is wrong,
   the page is wrong, and anyone can see it. Add a test account here the day it is made. */
export const TEAM = new Set([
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
  // guest accounts the team made to test with (Oct–Nov 2026)
  "pickle.players.kibble.near",
  "maame.players.kibble.near",
  "isaac.players.kibble.near",
  "tester.players.kibble.near",
  "audit1205.guests.kibble.near",
]);

export const isTeam = (account: string | null | undefined) => !!account && TEAM.has(account);
