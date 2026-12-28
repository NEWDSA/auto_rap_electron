import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import Layout from '@/views/layout/Layout.vue'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: Layout,
    redirect: '/home',
    children: [
      {
        path: 'home',
        name: 'Home',
        component: () => import('@/views/home/index.vue'),
        meta: {
          title: '首页',
          icon: 'House',
        },
      },
      {
        path: 'designer',
        name: 'Designer',
        component: () => import('@/views/designer/index.vue'),
        meta: {
          title: '流程设计',
          icon: 'Edit',
        },
      },
      {
        path: 'tasks',
        name: 'Tasks',
        component: () => import('@/views/tasks/index.vue'),
        meta: {
          title: '任务管理',
          icon: 'List',
        },
      },
      {
        path: 'settings',
        name: 'Settings',
        component: () => import('@/views/settings/index.vue'),
        meta: {
          title: '系统设置',
          icon: 'Setting',
        },
      },
      {
        path: 'license',
        name: 'License',
        component: () => import('@/views/license/index.vue'),
        meta: {
          title: '许可证管理',
          icon: 'Key',
        },
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    component: () => import('@/views/error/404.vue'),
  },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

// 路由守卫
router.beforeEach((to, _from, next) => {
  // 设置标题
  document.title = `${to.meta.title || 'AutoRAP'} - 自动化RPA工具`
  next()
})

export default router
