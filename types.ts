

export enum SourceType {
  AUDIO = 'AUDIO',
  TEXT = 'TEXT',
  IMAGE = 'IMAGE'
}

export type AudioNoteMode = 'book-note' | 'verbatim';

export interface Source {
  id: string;
  type: SourceType;
  content: string; // Text content or Base64 audio/image string
  mimeType?: string; // For audio/image
  name: string;
  transcription?: string; // Enhanced book note (or verbatim transcript) used for book generation
  rawTranscript?: string; // Original verbatim transcript preserved alongside enhanced book note
  noteMode?: AudioNoteMode;
  durationSec?: number;
  transcriptionError?: string;
  isProcessing: boolean;
}

export interface ChapterOutline {
  chapterNumber: number;
  title: string;
  summary: string;
}

export type WritingStyle = 'standard' | 'literary' | 'humorous' | 'technical' | 'simple' | 'sarcastic';

export type BookType = 'standard' | 'childrens';

export type ChildrensAgeGroup = '0-3' | '3-5' | '5-8';
export type ChildrensTrimSize = '8.5x8.5' | '8x10' | '8.5x11' | '8.25x6';
export type ChildrensPageCount = number;
export type ChildrensStoryStyle = 'rhyming' | 'bedtime' | 'silly' | 'adventure' | 'educational';
export type ChildrensArtStylePreset =
  | 'watercolor'
  | 'gouache'
  | 'pastel'
  | 'ink-wash'
  | '3d-storybook'
  | 'paper-cutout'
  | 'custom';

export type ChildrensFontFamily = 'storybook-serif' | 'rounded-sans' | 'playful-display';
export type ChildrensBackdropStyle =
  | 'blended'
  | 'frosted-light'
  | 'cream-card'
  | 'dark-scrim'
  | 'none';

export interface ChildrensTypography {
  fontFamily: ChildrensFontFamily;
  fontSize: number;
  textColor: string;
  backdropStyle: ChildrensBackdropStyle;
}

export interface ChildrensConfig {
  ageGroup: ChildrensAgeGroup;
  trimSize: ChildrensTrimSize;
  includeBleed: boolean;
  targetPageCount: ChildrensPageCount;
  storyStyle: ChildrensStoryStyle;
  artStylePreset: ChildrensArtStylePreset;
  artStylePrompt: string;
  dedication?: string;
  typography: ChildrensTypography;
}

export interface CharacterVisualDNA {
  buildAndScale: string;
  faceAndFeatures: string;
  exactMarkings: string;
  colors: string;
  signatureDetails: string;
  neverChangeRules: string;
}

export interface CharacterOutfit {
  id: string;
  name: string;
  description: string;
}

export type VaultCharacterStatus = 'draft' | 'locked';

export interface VaultCharacter {
  id: string;
  name: string;
  role: string;
  seriesTag?: string;
  lockedArtStyle: ChildrensArtStylePreset;
  lockedArtStylePrompt?: string;
  status: VaultCharacterStatus;
  visualDNA: CharacterVisualDNA;
  outfits: CharacterOutfit[];
  turnaroundSheetUrl?: string; // Clean 3-view full-body model sheet (Front, 3/4, Back on plain white background, zero text)
  previousTurnaroundSheetUrl?: string; // 1-step undo snapshot for "Tweak Sheet"
  sourcePhotoData?: string; // Optional uploaded pet/person primary reference photo
  sourcePhotos?: string[]; // Optional 1-3 uploaded photos used during character building
  lastModified: number;
}

export interface CharacterBibleEntry {
  id: string;
  name: string;
  role: string;
  visualDescriptor: string;
  referenceImageBase64?: string;
  sourcePhotoBase64?: string;
  // Optional Character Vault snapshot fields (backward compatible with all existing books)
  vaultCharacterId?: string;
  seriesTag?: string;
  lockedArtStyle?: ChildrensArtStylePreset;
  visualDNA?: CharacterVisualDNA;
  outfits?: CharacterOutfit[];
  activeOutfitId?: string;
  turnaroundSheetUrl?: string;
}

export type PicturePageLayout =
  | 'full-bleed-text-bottom'
  | 'full-bleed-text-top'
  | 'facing-text-left-art-right'
  | 'framed-vignette';

export interface PicturePage {
  id: string;
  pageNumber: number;
  storyText: string;
  illustrationPrompt: string;
  characterIds: string[];
  layout: PicturePageLayout;
  layoutOverride?: boolean; // A layout deliberately selected by the author.
  imageBase64?: string;
  previousImageBase64?: string; // 1-step "Revert" undo snapshot for "Fix Character"
  outfitOverrides?: Record<string, string>; // characterId -> outfitId for per-page outfit override
  imageStatus?: 'idle' | 'generating' | 'done' | 'error';
  errorMessage?: string;
}

export interface BookOutline {
  title: string;
  description: string;
  chapters: ChapterOutline[];
  coverImage?: string;
  backCoverImage?: string;
}

export interface ChapterContent {
  chapterNumber: number;
  title: string;
  content: string;
  isGenerating: boolean;
  generationError?: string;
  image?: string; // Base64 string for chapter sketch/illustration
}

export interface ManuscriptQuestion {
  id: string;
  question: string;
  options: string[];
  recommendedOption: number;
}

export interface ManuscriptDirection {
  questions: ManuscriptQuestion[];
  answers: Record<string, string>;
}

export interface MarketTrendIdea {
  genre: string;
  whyTrending: string;
  salesPotential: string;
  targetAudience: string;
  bookTitle: string;
  bookIdeaPrompt: string;
  specialInstructions: string;
  recommendedStyle: WritingStyle;
  // Optional children's book trend fields
  category?: 'standard' | 'childrens';
  ageGroup?: ChildrensAgeGroup;
  trimSize?: ChildrensTrimSize;
  artStylePreset?: ChildrensArtStylePreset;
  storyStyle?: ChildrensStoryStyle;
}

export type PictureBookCreationStep = 0 | 1 | 2 | 3;

export interface PictureBookBuild {
  phase: 'writing' | 'cover' | 'illustrating' | 'needs-attention' | 'ready';
  pageNumber?: number;
  coverError?: string;
  error?: string;
}

export interface BookProject {
  id: string;
  title: string;
  lastModified: number;
  sources: Source[];
  outline: BookOutline | null;
  chapters: ChapterContent[];
  currentStep: number; // 0: Sources, 1: Outline/Storyboard, 2: Writing/Illustrated Studio
  seriesId?: string;
  seriesIndex?: number;
  audioVoice?: string; // Preferred voice for TTS
  customInstruction?: string; // User-defined prompt instructions
  writingStyle?: WritingStyle; // Preferred writing style
  manuscriptDirection?: ManuscriptDirection;
  manuscriptSampleChapter?: number;
  authorName?: string; // Author / creator name printed on book covers and title pages
  // Children's Illustrated Book Studio extensions (optional for 100% backward compatibility)
  bookType?: BookType;
  childrensConfig?: ChildrensConfig;
  characterBible?: CharacterBibleEntry[];
  picturePages?: PicturePage[];
  pictureBookCreationStep?: PictureBookCreationStep;
  pictureBookLayoutMode?: 'facing' | 'full-bleed'; // Preferred illustration layout chosen during creation
  pictureBookBuild?: PictureBookBuild;
}

/**
 * Structured plan produced by the conversational book agent.
 * The agent only fills meaningful values once it has enough information;
 * `app` validates and normalizes the payload before using it.
 */
export interface BookAgentPlan {
  title: string;
  description: string;
  bookType: BookType;
  genre: string;
  audience: string;
  tone: string;
  chapterCount: number;
  writingStyle: WritingStyle;
  customInstruction: string;
  sourceNotes: string;
  childrensAgeGroup: ChildrensAgeGroup;
  childrensStoryStyle: ChildrensStoryStyle;
  childrensArtStyle: ChildrensArtStylePreset;
  childrensPageCount: number;
  dedication: string;
}

export interface BookAgentMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type AgentBuildPhase = 'preparing' | 'outline' | 'storyboard' | 'chapter' | 'done';

export interface AgentBuildProgress {
  phase: AgentBuildPhase;
  completed: number;
  total: number;
  label: string;
}

export interface AgentBuildResult {
  ok: boolean;
  projectId?: string;
  title?: string;
  chapterCount?: number;
  pageCount?: number;
  cancelled?: boolean;
  error?: string;
}

export interface SignupProfile {
  fullName: string;
  penName?: string;
  email?: string;
}

export interface User {
  username: string;
  folderId: string;
  backendUrl: string; // The Google Apps Script URL
  fullName?: string;
  penName?: string;
  email?: string;
  sessionToken?: string;
}

export type CloudExportCategory =
  | 'pdf'
  | 'cover'
  | 'docx'
  | 'video'
  | 'doc'
  | 'other';

export interface CloudExportRecord {
  id: string;
  fileName: string;
  category: CloudExportCategory;
  mimeType: string;
  url: string;
  downloadUrl?: string;
  projectId?: string;
  projectTitle?: string;
  sizeBytes?: number;
  updatedAt: number;
}

export interface SyncedUserSettings {
  modelPreferences?: {
    writing: string;
    editing: string;
    image: string;
    transcription: string;
    tts: string;
  };
  defaultAuthorName?: string;
  updatedAt: number;
}

export enum AppView {
  AUTH = 'AUTH',
  DASHBOARD = 'DASHBOARD',
  EDITOR = 'EDITOR'
}
