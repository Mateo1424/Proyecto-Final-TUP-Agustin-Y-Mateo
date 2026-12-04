import { request } from './client.js';
const query = values => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== null)).toString();
export const chatApi = {
  direct: (recipientId, signal) => request('/chats/direct', { method: 'POST', data: { recipientId }, signal }),
  list: ({ cursor, signal } = {}) => request(`/chats?${query({ cursor, pageSize: 30 })}`, { signal }),
  requests: signal => request('/chats/requests', { signal }),
  respondRequest: (conversationId, action, signal) => request(`/chats/requests/${encodeURIComponent(conversationId)}/respond`, { method: 'POST', data: { action }, signal }),
  messages: (id, { before, after, signal } = {}) => request(`/chats/${encodeURIComponent(id)}/messages?${query({ before, after, pageSize: 30 })}`, { signal }),
  read: (id, messageId, signal) => request(`/chats/${encodeURIComponent(id)}/read`, { method: 'PUT', data: { messageId }, signal }),
  teamMessages: (teamId, { before, after, signal } = {}) => request(`/teams/${encodeURIComponent(teamId)}/chat?${query({ before, after, pageSize: 50 })}`, { signal }),
  sendTeamMessage: (teamId, { text, clientMessageId }, signal) => request(`/teams/${encodeURIComponent(teamId)}/chat`, { method: 'POST', data: { text, clientMessageId }, signal }),
};
