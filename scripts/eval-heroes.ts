/**
 * Hand-made heroes for the category eval (scripts/campaign-eval.ts, EVAL_CATEGORIES): one per
 * category, typed into the setup the way a player would (story, title, then name, class, origin
 * and looks). Written for the eval on 2026-12-08; not shown in the app.
 */
import type { ExperienceCategory } from '../src/types';

export interface HandHero {
  pronouns: string;
  title: string;
  premise: string;
  name: string;
  roleClass: string;
  origin: string;
  appearance: string;
}

export const HAND_HEROES: Record<ExperienceCategory, HandHero> = {
  dnd: {
    pronouns: 'she/her', title: 'The Salt Road Toll',
    premise: 'You guard caravans on the salt road for a living. Three wagons vanished at the old toll bridge this month, and the last driver came back babbling about a bridge troll who takes payment in names. The merchants want the road open by the next market day.',
    name: 'Brenna Hollowell', roleClass: 'Fighter', origin: 'Hill dwarf', appearance: 'Broad, freckled, a braided red beard-ribbon and a dented shield.'
  },
  fantasy: {
    pronouns: 'he/him', title: 'The Lamplighter\'s Debt',
    premise: 'You light the lamps of a river city where the lamps keep the fog spirits out. Someone has been snuffing them one street at a time, and your guild master blames you. You have three nights to find out who before the whole east bank goes dark.',
    name: 'Oren Vasse', roleClass: 'Lamplighter', origin: 'River-city commoner', appearance: 'Thin, soot on his cuffs, a long brass lighting pole.'
  },
  adventure: {
    pronouns: 'they/them', title: 'Below the Ninth Cataract',
    premise: 'You are a river guide hired by a nervous survey team to reach a temple below the ninth cataract. The last guide who went there left a half-burned map and a warning carved into a canoe paddle. The rains start in six days.',
    name: 'Ash Moreno', roleClass: 'River Guide', origin: 'Delta town', appearance: 'Sun-browned, a rope coil over one shoulder, sandals patched with tyre rubber.'
  },
  historical_adventure: {
    pronouns: 'she/her', title: 'The Courier of Lyon, 1793',
    premise: 'It is 1793 and Lyon is under siege. You carry letters through the lines for a printer who smuggles pardons. Tonight a letter you carry names a man about to be arrested, and he is the printer\'s own brother.',
    name: 'Margot Delarue', roleClass: 'Courier', origin: 'Silk weaver\'s daughter', appearance: 'Dark wool coat, ink-stained gloves, hair under a red-trimmed cap.'
  },
  horror: {
    pronouns: 'he/him', title: 'Night Shift at Saint Agnes',
    premise: 'You work the night shift as a hospital porter at Saint Agnes, a half-closed old hospital. Patients on the third floor keep asking for a nurse nobody has hired. Tonight the third-floor lift starts coming down on its own.',
    name: 'Dev Okafor', roleClass: 'Hospital Porter', origin: 'Local, born two streets away', appearance: 'Tall, grey scrubs, a lanyard full of old keys.'
  },
  cozy_ghibli: {
    pronouns: 'she/her', title: 'The Bakery on Cloud Hill',
    premise: 'You have just taken over your late aunt\'s bakery on a hill where the clouds sit low. The ovens only light for someone the bakery likes, and so far they don\'t like you. The spring festival needs three hundred honey buns.',
    name: 'Mina Toyama', roleClass: 'Baker', origin: 'City girl moved to the country', appearance: 'Flour on her apron, short bob, a bicycle with a basket.'
  },
  romantic: {
    pronouns: 'he/him', title: 'Second Draft',
    premise: 'You run a tiny bookshop that is about to lose its lease. The developer\'s architect, who keeps coming in to measure the walls, turns out to be the person who broke your heart in college. She wants to save the building; her boss wants it gone.',
    name: 'Theo Lindqvist', roleClass: 'Bookshop Owner', origin: 'Small coastal town', appearance: 'Round glasses, cardigan with a pen in the pocket.'
  },
  revenge: {
    pronouns: 'she/her', title: 'The Vineyard Ledger',
    premise: 'Your family lost its vineyard to a forged loan, and your father took the blame. Ten years later you come back under a new name as the new sommelier at the estate. The man who forged the papers now owns it, and he is hosting a harvest auction.',
    name: 'Celine Marchand', roleClass: 'Sommelier', origin: 'Disinherited winemaking family', appearance: 'Black dress, silver tastevin on a chain, calm eyes.'
  },
  apocalypse: {
    pronouns: 'they/them', title: 'Signal from the Dam',
    premise: 'Five years after the grid failed, you fix radios for a settlement built in a dry riverbed. A signal is coming from the hydro dam upriver, repeating your settlement\'s name. Raiders also heard it.',
    name: 'Kit Arroyo', roleClass: 'Radio Mechanic', origin: 'Riverbed settlement', appearance: 'Goggles, a tool belt of mismatched screwdrivers, a scarf over the mouth.'
  },
  zombie: {
    pronouns: 'he/him', title: 'Last Ferry from Harrow Island',
    premise: 'The outbreak reached Harrow Island this morning. You are the ferry\'s deckhand, the captain is missing, and the last ferry leaves at dusk with or without passengers. Your younger sister is somewhere in the school on the far side of the island.',
    name: 'Luca Ferrante', roleClass: 'Ferry Deckhand', origin: 'Island-born', appearance: 'Orange life vest, a boat hook, salt-cracked hands.'
  },
  cosmic_horror: {
    pronouns: 'she/her', title: 'The Tide Tables',
    premise: 'You are an archivist sent to catalogue a dead lighthouse keeper\'s papers. His tide tables predict tides for dates that have not happened yet, and the latest one is tomorrow. The town has started leaving its doors open at night.',
    name: 'Ruth Calloway', roleClass: 'Archivist', origin: 'University town', appearance: 'Wool coat, cotton gloves, a satchel of index cards.'
  },
  psychedelic_trip: {
    pronouns: 'they/them', title: 'The Colour Under the Door',
    premise: 'You painted a door on your studio wall as a joke. This morning there is light under it, and a colour you have no name for keeps leaking into your paintings. A gallery opening is tonight and every canvas is changing.',
    name: 'Jules Amari', roleClass: 'Painter', origin: 'Studio loft in the art district', appearance: 'Paint-spattered overalls, bleached hair, mismatched socks.'
  },
  tiktok_drama: {
    pronouns: 'she/her', title: 'The Bridesmaid Who Knew',
    premise: 'You are the maid of honour at your best friend\'s wedding. At the rehearsal dinner you saw the groom\'s phone light up with a message from your best friend\'s sister. The wedding is tomorrow at noon and the whole family is filming everything.',
    name: 'Dani Reyes', roleClass: 'Maid of Honour', origin: 'Best friend since kindergarten', appearance: 'Sage bridesmaid dress, phone always in hand, sharp eyeliner.'
  },
  ancient_greek: {
    pronouns: 'he/him', title: 'The Oracle\'s Mistake',
    premise: 'You are a young runner from Megara who carried a question to the oracle at Delphi for your city. The answer you brought home started a war council. Now you suspect the priestess was paid to give it.',
    name: 'Kleon of Megara', roleClass: 'Runner', origin: 'Megarian farmer\'s son', appearance: 'Lean, short chiton, a bronze message tube on a cord.'
  },
  mythology: {
    pronouns: 'she/her', title: 'The Raven Who Stole Winter',
    premise: 'Winter has not come to the northern fjords this year, and the elders say a raven stole it in a sack. You are the youngest of the seal hunters and the only one who can understand birds. The ice spirits are getting angry.',
    name: 'Sigrun Ottarsdottir', roleClass: 'Seal Hunter', origin: 'Fjord village', appearance: 'Sealskin hood, a bone harpoon, a raven feather in her braid.'
  },
  real_life: {
    pronouns: 'he/him', title: 'The Group Project',
    premise: 'You are a second-year nursing student. Your group project is due Friday, one member has vanished, and another just copied your half and handed it in early under their own name. You also have a hospital placement shift tomorrow at six.',
    name: 'Sam Patel', roleClass: 'Nursing Student', origin: 'Commutes from his parents\' house', appearance: 'Navy scrubs, a backpack covered in highlighter, tired eyes.'
  }
};
