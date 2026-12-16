type VocabularyCardStatus = "new" | "learning" | "review";
type VocabularyGrade = "again" | "hard" | "good";
type VocabularyReviewMode = "recognize" | "spelling";

type VocabularyContextType = {
  id: string;
  text: string;
  translation?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  createdAt: number;
};

type VocabularyCardDetails = {
  phrases: string[];
  derivatives: string[];
  synonyms: string[];
};

type VocabularyCardType = {
  id: string;
  word: string;
  normalizedWord: string;
  language: string;
  phonetic: string | null;
  pos: string | null;
  translation: string | null;
  definition: string | null;
  contexts: VocabularyContextType[];
  details: VocabularyCardDetails;
  status: VocabularyCardStatus;
  ease: number;
  intervalDays: number;
  dueAt: number;
  reps: number;
  lapses: number;
  lastGrade: VocabularyGrade | null;
  lastReviewedAt: number | null;
  createdAt: string;
  updatedAt: string;
};

type VocabularyContextInput = {
  text: string;
  translation?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
};

type VocabularyCardCreateInput = {
  word: string;
  phonetic?: string | null;
  pos?: string | null;
  translation?: string | null;
  definition?: string | null;
  language?: string;
  contexts?: VocabularyContextInput[];
  details?: VocabularyCardDetails;
};

type VocabularyCardPatch = Partial<
  Pick<
    VocabularyCardType,
    "word" | "phonetic" | "pos" | "translation" | "definition" | "details"
  >
>;

type VocabularyListParams = {
  query?: string;
  status?: "all" | VocabularyCardStatus;
  limit?: number;
  offset?: number;
};

type VocabularyFindDueParams = {
  limit?: number;
  mode?: VocabularyReviewMode;
};

type VocabularyStats = {
  total: number;
  due: number;
  new: number;
  learning: number;
  review: number;
};


type VocabularyLocalHint = {
  word: string;
  phonetic: string | null;
  pos: string | null;
  translation: string | null;
  definition: string | null;
  examples: string[];
  example: string | null;
  exampleTranslation: string | null;
  phrases: string[];
  derivatives: string[];
  synonyms: string[];
  sources: string[];
};

type VocabularyCardsApi = {
  list: (
    params?: VocabularyListParams
  ) => Promise<{ cards: VocabularyCardType[]; total: number }>;
  findDue: (params?: VocabularyFindDueParams) => Promise<{
    cards: VocabularyCardType[];
    dueCount: number;
    nextDueAt: number | null;
  }>;
  findByWord: (params: {
    word: string;
    language?: string;
  }) => Promise<VocabularyCardType | null>;
  get: (id: string) => Promise<VocabularyCardType | null>;
  create: (input: VocabularyCardCreateInput) => Promise<{
    card: VocabularyCardType;
    created: boolean;
    contextAdded: boolean;
  }>;
  update: (id: string, patch: VocabularyCardPatch) => Promise<VocabularyCardType>;
  addContext: (
    id: string,
    context: VocabularyContextInput
  ) => Promise<{ card: VocabularyCardType; contextAdded: boolean }>;
  removeContext: (id: string, contextId: string) => Promise<VocabularyCardType>;
  remove: (id: string) => Promise<boolean>;
  rate: (
    id: string,
    grade: VocabularyGrade,
    attemptId?: string
  ) => Promise<{ card: VocabularyCardType; canUndo: boolean }>;
  submitSpelling: (
    id: string,
    answer: string,
    attemptId?: string
  ) => Promise<{ card: VocabularyCardType; correct: boolean; canUndo: boolean }>;
  undoLastReview: (id: string) => Promise<{
    card: VocabularyCardType;
    undoneMode: VocabularyReviewMode;
  } | null>;
  stats: () => Promise<VocabularyStats>;
  lookupLocal: (word: string) => Promise<VocabularyLocalHint | null>;
};
