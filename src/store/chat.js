import { create } from 'zustand';
import { emptyChatState } from '../utils/chatRuntime.js';
export const useChatStore = create(emptyChatState);
let runtime = null;
export function bindChatRuntime(next) { runtime = next; }
export function getChatRuntime() { return runtime; }
