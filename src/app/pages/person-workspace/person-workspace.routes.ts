import { Routes } from '@angular/router';
import { requireRoles, requireSelfOrManager } from '../../core/role.guard';
import { ROUTE_ROLES } from '../../core/route-access';

/** Lazy children under `/workspace/people` (parent เปิดให้ member เข้าเฉพาะรายคนของตัวเอง). */
export const PERSON_WORKSPACE_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./person-workspace-shell').then((m) => m.PersonWorkspaceShell),
    children: [
      {
        path: '',
        canActivate: [requireRoles(...ROUTE_ROLES.directory)],
        loadComponent: () => import('./person-directory').then((m) => m.PersonDirectoryPage),
      },
      {
        path: ':personId',
        canActivate: [requireSelfOrManager()],
        loadComponent: () =>
          import('./person-workspace-detail').then((m) => m.PersonWorkspaceDetailPage),
      },
    ],
  },
];
