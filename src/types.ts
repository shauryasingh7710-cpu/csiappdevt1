export type ParticipantStatus = 'confirmed' | 'waitlisted';

export type ListInfo = {
  id: string;
  title: string;
  description: string;
  capacity: number | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  confirmedCount: number;
  waitlistedCount: number;
};

export type ParticipantEntry = {
  id: string;
  name: string;
  status: ParticipantStatus;
  createdAt: number;
  promotedAt: number | null;
};

export type Viewer = {
  isOwner: boolean;
  participant: (ParticipantEntry & { position: number }) | null;
};

export type ListView = {
  list: ListInfo;
  entries: ParticipantEntry[];
  viewer: Viewer;
  alreadyJoined?: boolean;
};

export type ListSummary = Pick<
  ListInfo,
  'id' | 'title' | 'description' | 'capacity' | 'revision' | 'createdAt' | 'confirmedCount' | 'waitlistedCount'
>;

export type CreateListInput = {
  title: string;
  description: string;
  capacity: number | null;
};

export type JoinResult = ListView & { alreadyJoined: boolean };
