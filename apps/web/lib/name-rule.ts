/** A pet's name as the pets contract takes it: 2 to 24 letters, digits, spaces, apostrophes or dashes, with at
    least two letters or digits (5 Nov scan: "--" passed here and was refused by the contract as "taken"). */
export const validPetName = (name: string): boolean => /^[A-Za-z0-9 '-]{2,24}$/.test(name) && (name.match(/[A-Za-z0-9]/g) ?? []).length >= 2;
