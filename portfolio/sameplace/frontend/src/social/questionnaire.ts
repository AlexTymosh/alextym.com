export const questions=["birthday","city","hobbies","sports","travel","music","films","books","food","drinks","dream","motto","quote","memory"] as const;
export type Question=typeof questions[number];
export type Questionnaire=Partial<Record<Question,string>>;
