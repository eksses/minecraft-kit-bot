import { useEffect } from 'react';
import { api } from '@/services/apiClient';
import { useAuth } from '../context/AuthContext';

export function useRealtime(botIds = [], groupIds = []) {
  const { user } = useAuth();

  useEffect(() => {
    if (!user?.id) return;
    api.realtime.connect();

    const botKey = botIds.join(',');
    const groupKey = groupIds.join(',');

    // Subscribe to bots
    const currentBots = botKey ? botKey.split(',') : [];
    currentBots.forEach(id => api.realtime.subscribeBot(id));

    // Subscribe to bot groups
    const currentGroups = groupKey ? groupKey.split(',') : [];
    currentGroups.forEach(id => api.realtime.subscribeGroup(id));

    return () => {
      currentBots.forEach(id => api.realtime.unsubscribeBot(id));
      currentGroups.forEach(id => api.realtime.unsubscribeGroup(id));
    };
  }, [user?.id, botIds.join(','), groupIds.join(',')]);

  return api.realtime;
}
