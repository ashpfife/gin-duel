// The three bots at the table.
export const PERSONAS = {
  easy: {
    level: 'easy', name: 'Lulu', title: 'The Debutante', difficulty: 'Easy',
    blurb: 'Plays her own cards and knocks the moment she can. Rarely takes from the discard pile.',
    hue: 'lulu',
  },
  medium: {
    level: 'medium', name: 'Fitz', title: 'The Club Regular', difficulty: 'Medium',
    blurb: 'Builds solid melds and keeps useful pairs. Doesn’t watch what you pick up.',
    hue: 'fitz',
  },
  hard: {
    level: 'hard', name: 'The Baroness', title: 'The House Shark', difficulty: 'Hard',
    blurb: 'Counts every unseen card, reads your pick-ups, and only knocks when the odds say you can’t undercut her.',
    hue: 'baroness',
  },
  classic: {
    level: 'classic', name: 'Old Fitz', title: 'The Original Bot', difficulty: 'Classic',
    blurb: 'The bot from the first version of Gin Duel, kept so old challenge links still work.',
    hue: 'fitz',
  },
};

export const persona = level => PERSONAS[level] || PERSONAS.medium;
