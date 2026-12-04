import { request } from './client.js';

export const socialApi = {
  searchPlayers: (query = '', limit = 20, signal) =>
    request('/users/search', { params: { query, limit }, signal }),
  getFollowStatus: (targetId, signal) =>
    request(`/social/status/${encodeURIComponent(targetId)}`, { signal }),
  follow: targetId =>
    request(`/social/follow/${encodeURIComponent(targetId)}`, { method: 'POST' }),
  unfollow: targetId =>
    request(`/social/follow/${encodeURIComponent(targetId)}`, { method: 'DELETE' }),
  getFollowers: (targetId, signal) =>
    request(`/social/followers/${encodeURIComponent(targetId)}`, { signal }),
  getFollowing: (targetId, signal) =>
    request(`/social/following/${encodeURIComponent(targetId)}`, { signal }),
  getNotifications: (limit = 20, signal) =>
    request('/social/notifications', { params: { limit }, signal }),
  markNotificationRead: id =>
    request(`/social/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' }),
  markAllNotificationsRead: () =>
    request('/social/notifications/read-all', { method: 'PUT' }),
};
