import { request } from './client.js';
const query = values => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== null)).toString();
export const chatApi = {
  direct: (recipientId, signal) => request('/chats/direct', { method: 'POST', data: { recipientId }, signal }),
  list: ({ cursor, signal } = {}) => request(`/chats?${query({ cursor, pageSize: 30 })}`, { signal }),
  messages: (id, { before, after, signal } = {}) => request(`/chats/${encodeURIComponent(id)}/messages?${query({ before, after, pageSize: 30 })}`, { signal }),
  read: (id, messageId, signal) => request(`/chats/${encodeURIComponent(id)}/read`, { method: 'PUT', data: { messageId }, signal }),
};
