export interface StatsData {
  totalProcesses: number
  runningTasks: number
  todayExecutions: number
  successRate: number
}

export async function getStats(): Promise<StatsData> {
  return await window.electronAPI.invoke('get-stats')
}
