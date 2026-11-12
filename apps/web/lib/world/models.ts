/* Where the pets' 3D models are. The town draws every neighbour with the light model (4 to 8 thousand triangles) and
   the player's own pet with the detailed one its page shows (1.5 to 2 MB). Named here so the page can ask for them
   with its first bytes, while the town is still being built, rather than one after another once it is. */

export const MODEL_SPECIES = ["blob", "bot", "cat", "frog", "owl", "pup"] as const;
/** The species a model exists for; anything else is drawn as a pup. */
export const modelSpecies = (s: string): string => ((MODEL_SPECIES as readonly string[]).includes(s) ? s : "pup");
export const townModel = (species: string) => `/world/pets/${modelSpecies(species)}.glb`;
export const ownModel = (species: string) => `/pets/3d/lite/${modelSpecies(species)}.glb`;
