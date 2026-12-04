/**
 * Naming Dictionary for Fiorify Requirements V2 (Section 3).
 * Every user-visible string in the Requirements flow comes from here.
 */

export type RequirementsStepId = 'upload' | 'review' | 'requirements' | 'ui' | 'approve';

export const BRAND_NAME = 'Fiorify';

export const STEP_META: Record<
  RequirementsStepId,
  {
    id: RequirementsStepId;
    label: string;
    title: string;
    hint: string;
    primaryCta: string;
  }
> = {
  upload: {
    id: 'upload',
    label: 'Upload',
    title: 'Upload screenshots & documents',
    hint: 'Add your SAP screen captures, field lists, or process documents so Fiorify can read them.',
    primaryCta: 'Continue to review'
  },
  review: {
    id: 'review',
    label: 'Review',
    title: 'Check what we found',
    hint: 'Confirm, edit, or reject the found items extracted from your uploaded files.',
    primaryCta: 'Continue to requirements'
  },
  requirements: {
    id: 'requirements',
    label: 'Requirements',
    title: 'Confirm requirements',
    hint: 'Review and confirm the requirements that define your application scope.',
    primaryCta: 'Continue to UI design'
  },
  ui: {
    id: 'ui',
    label: 'UI design',
    title: 'Design the app screens',
    hint: 'Choose the screen layout, visible columns, and actions for your users.',
    primaryCta: 'Continue to approval'
  },
  approve: {
    id: 'approve',
    label: 'Approve',
    title: 'Review and approve',
    hint: 'Confirm the complete functional and UI design summary to unlock CDS Model.',
    primaryCta: 'Approve & continue to CDS Model'
  }
};

export const FOUND_ITEM_STATES = {
  PROPOSED: 'To check',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  EDITED_TAG: 'Edited'
} as const;

export const REQUIREMENT_STATES = {
  DRAFT: 'Draft',
  CONFIRMED: 'Confirmed',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  DEFERRED: 'Deferred'
} as const;

export const BANNERS = {
  STALE_APPROVAL: 'Changed after approval — re-approve before continuing.',
  APPROVED_NO_FILES: 'Approved without customer files — upload files and re-approve.'
} as const;
