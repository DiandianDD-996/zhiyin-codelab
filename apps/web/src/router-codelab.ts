import { createRouter, createWebHistory, useRoute } from 'vue-router';
import { defineComponent, defineAsyncComponent, h, type Component } from 'vue';
import { useSession } from './api';
import ProjectPageLoadError from './components/ProjectPageLoadError.vue';
import RouteLoadError from './components/RouteLoadError.vue';

type ViewLoader = () => Promise<{ default: Component }>;
const lazyView = (loader: ViewLoader, fallback: Component = RouteLoadError) =>
  () => loader().catch(() => fallback);
const asyncView = (loader: ViewLoader, fallback: Component = RouteLoadError) =>
  defineAsyncComponent({ loader, errorComponent: fallback });

// Vue Router resolves and caches this module before entering either project
// route. Keep the same loader for list/detail so navigation reuses the view.
const Projects = lazyView(() => import('./views/Projects.vue'), ProjectPageLoadError);
const Tasks = lazyView(() => import('./views/Tasks.vue'));
const Task = lazyView(() => import('./views/Task.vue'));
const TaskEntry = lazyView(() => import('./views/TaskEntry.vue'));
const Report = lazyView(() => import('./views/Report.vue'));
const ReportV2 = lazyView(() => import('./views/ReportV2.vue'));
const Settings = lazyView(() => import('./views/Settings.vue'));
const Unavailable = lazyView(() => import('./views/Unavailable.vue'));
const Assignments = lazyView(() => import('./views/Assignments.vue'));
const AssignmentDetail = asyncView(() => import('./views/AssignmentDetail.vue'));
const CourseTask = asyncView(() => import('./views/CourseTask.vue'));
const CourseSubmission = asyncView(() => import('./views/CourseSubmission.vue'));
const CourseGradingStudio = asyncView(() => import('./views/CourseGradingStudio.vue'));
const Classes = lazyView(() => import('./views/Classes.vue'));
const TeacherAnalytics = lazyView(() => import('./views/TeacherAnalytics.vue'));
// A task switch always gets fresh form, source and conversation state.
const isolatedCoursePage = (page: Component) => defineComponent({setup(){const route=useRoute();return ()=>h(page,{key:route.path});}});
// Normalize before createWebHistory captures its initial location.
if (location.hash.startsWith('#/')) {
  const target = location.hash.slice(1);
  if (!target.startsWith('//')) history.replaceState(null, '', target);
}
const businessPage = (legacyLoader: ViewLoader, currentLoader: ViewLoader) => {
  const LegacyView = asyncView(legacyLoader);
  const CurrentView = asyncView(currentLoader);
  return defineComponent({
    setup() {
      const session = useSession();
      return () => h(session.businessVersion === 2 ? CurrentView : LegacyView);
    },
  });
};
const TaskByVersion = businessPage(() => import('./views/Task.vue'), () => import('./views/TaskEntry.vue'));
const ReportByVersion = businessPage(() => import('./views/Report.vue'), () => import('./views/ReportV2.vue'));
// The workspace gates page mounting on the authenticated session.
export default createRouter({
  history: createWebHistory(),
  routes: [
    {path: '/', component: Tasks},
    {path: '/login', redirect: to => {
      const target = to.query.redirect;
      return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/login')
        ? target : '/projects';
    }},
    {path: '/projects', component: Projects},
    {path: '/projects/:id', component: Projects},
    {path: '/tasks', component: Tasks},
    {path: '/assignments', component: Assignments},
    {path: '/classes', component: Classes},
    {path: '/assignments/:id', component: isolatedCoursePage(AssignmentDetail)},
    {path: '/course-tasks/:id', component: isolatedCoursePage(CourseTask)},
    {path: '/course-tasks/:taskId/grade', component: isolatedCoursePage(CourseGradingStudio)},
    {path: '/course-submissions/:id', component: isolatedCoursePage(CourseSubmission)},
    {path: '/tasks/:id', component: TaskByVersion},
    {path: '/runs/:id', component: ReportByVersion},
    {path: '/publications/:publicationId', component: ReportV2},
    {path: '/legacy/tasks/:id', component: Task},
    {path: '/legacy/runs/:id', component: Report},
    {path: '/teacher/tasks', redirect: '/tasks'},
    {path: '/teacher/students', redirect: '/tasks'},
    {path: '/student/courses', redirect: '/tasks'},
    // Prototype IDs cannot be treated as real task/run/publication IDs.
    {path: '/teacher/review/:id', component: Unavailable},
    {path: '/student/submit/:id', component: Unavailable},
    {path: '/student/report/:id', component: Unavailable},
    {path: '/teacher/analytics', component: TeacherAnalytics},
    {path: '/notifications', component: Unavailable},
    {path: '/settings', component: Settings},
    {path: '/welcome', component: lazyView(() => import('./views/Landing.vue')), meta: { public: true }},
    {path: '/:pathMatch(.*)*', component: Unavailable},
  ],
});
