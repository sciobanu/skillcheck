import { linkCodec } from "../candidates/links.js";

// Its own key label: a candidate link never reads as a member invitation, nor the other way round.
const member = linkCodec("member-invite-link-v1");

/** The token of a member invitation's join link: workspace id and invitation id under a MAC. */
export const signInviteLink = member.sign;
export const readInviteLink = member.read;

export const inviteUrl = (appUrl: string, token: string) => `${appUrl}/join?token=${token}`;
