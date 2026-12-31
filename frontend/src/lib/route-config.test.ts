import {
  ADMIN_ROUTES,
  PERMISSION_ROUTE_EXCEPTIONS,
  getRoutePermissionException,
  isAdminRoute,
} from './route-config';
import { Permission } from '@/lib/permissions';

describe('route-config — rota /dashboard/dds (achado I1)', () => {
  describe('ADMIN_ROUTES', () => {
    it('inclui /dashboard/dds como rota protegida', () => {
      expect(ADMIN_ROUTES).toContain('/dashboard/dds');
    });

    it('isAdminRoute retorna true para /dashboard/dds', () => {
      expect(isAdminRoute('/dashboard/dds')).toBe(true);
    });

    it('isAdminRoute retorna true para sub-rotas de /dashboard/dds', () => {
      expect(isAdminRoute('/dashboard/dds/new')).toBe(true);
      expect(isAdminRoute('/dashboard/dds/edit/some-id')).toBe(true);
    });

    it('isAdminRoute retorna false para /dashboard/dds-outras-coisas (sem falso positivo)', () => {
      expect(isAdminRoute('/dashboard/dds-extras')).toBe(false);
    });
  });

  describe('PERMISSION_ROUTE_EXCEPTIONS', () => {
    it('inclui exceção can_view_dds para /dashboard/dds', () => {
      const exception = PERMISSION_ROUTE_EXCEPTIONS.find(
        (e) => e.route === '/dashboard/dds',
      );
      expect(exception).toBeDefined();
      expect(exception?.permission).toBe(Permission.CAN_VIEW_DDS);
    });

    it('getRoutePermissionException retorna can_view_dds para /dashboard/dds', () => {
      expect(getRoutePermissionException('/dashboard/dds')).toBe(Permission.CAN_VIEW_DDS);
    });

    it('getRoutePermissionException retorna can_view_dds para sub-rotas de DDS', () => {
      expect(getRoutePermissionException('/dashboard/dds/new')).toBe(Permission.CAN_VIEW_DDS);
      expect(getRoutePermissionException('/dashboard/dds/edit/123')).toBe(Permission.CAN_VIEW_DDS);
    });

    it('getRoutePermissionException retorna undefined para rotas não registradas', () => {
      expect(getRoutePermissionException('/dashboard/companies')).toBeUndefined();
    });

    it('não concede exceção por falso prefixo de rota', () => {
      expect(getRoutePermissionException('/dashboard/dds-extras')).toBeUndefined();
    });

    it('getRoutePermissionException retorna undefined para null', () => {
      expect(getRoutePermissionException(null)).toBeUndefined();
    });
  });

  describe('regressão — exceções existentes não foram removidas', () => {
    const expectedExceptions = [
      { route: '/dashboard/activities', permission: Permission.CAN_VIEW_ACTIVITIES },
      { route: '/dashboard/risks', permission: Permission.CAN_VIEW_RISKS },
      { route: '/dashboard/trainings', permission: Permission.CAN_VIEW_TRAININGS },
      { route: '/dashboard/medical-exams', permission: Permission.CAN_VIEW_MEDICAL_EXAMS },
      { route: '/dashboard/epis', permission: Permission.CAN_MANAGE_CATALOGS },
      { route: '/dashboard/epi-fichas', permission: Permission.CAN_VIEW_EPI_ASSIGNMENTS },
      { route: '/dashboard/tools', permission: Permission.CAN_MANAGE_CATALOGS },
      { route: '/dashboard/machines', permission: Permission.CAN_MANAGE_CATALOGS },
      { route: '/dashboard/sites', permission: Permission.CAN_MANAGE_SITES },
      { route: '/dashboard/users', permission: Permission.CAN_MANAGE_USERS },
      { route: '/dashboard/dds', permission: Permission.CAN_VIEW_DDS },
      { route: '/dashboard/checklists', permission: Permission.CAN_VIEW_CHECKLISTS },
      { route: '/dashboard/checklist-models', permission: Permission.CAN_VIEW_CHECKLISTS },
      { route: '/dashboard/nonconformities', permission: Permission.CAN_VIEW_NC },
      { route: '/dashboard/pts', permission: Permission.CAN_VIEW_PT },
    ];

    test.each(expectedExceptions)(
      'mantém exceção $route → $permission',
      ({ route, permission }) => {
        expect(getRoutePermissionException(route)).toBe(permission);
      },
    );
  });

  describe('rota /dashboard/pts e tela do vigia', () => {
    it('protege /dashboard/pts e /dashboard/pts/[id]/vigia via Permission.CAN_VIEW_PT', () => {
      expect(ADMIN_ROUTES).toContain('/dashboard/pts');
      expect(isAdminRoute('/dashboard/pts')).toBe(true);
      expect(isAdminRoute('/dashboard/pts/pet-1/vigia')).toBe(true);
      expect(isAdminRoute('/dashboard/pts-extras')).toBe(false);
      expect(getRoutePermissionException('/dashboard/pts')).toBe(Permission.CAN_VIEW_PT);
      expect(getRoutePermissionException('/dashboard/pts/pet-1/vigia')).toBe(Permission.CAN_VIEW_PT);
      expect(getRoutePermissionException('/dashboard/pts-extras')).toBeUndefined();
    });
  });
});
