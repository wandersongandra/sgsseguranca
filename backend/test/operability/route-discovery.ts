import type { INestApplication, Type } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../src/shared/decorators/public.decorator';
import { TENANT_OPTIONAL_KEY } from '../../src/shared/decorators/tenant-optional.decorator';

export type DiscoveredRoute = {
  module: string;
  controller: string;
  handler: string;
  method: 'GET';
  path: string;
  isPublic: boolean;
  tenantOptional: boolean;
};

function firstPath(value: unknown): string {
  if (Array.isArray(value)) {
    return firstPath(value[0]);
  }
  return typeof value === 'string' ? value : '';
}

function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part.length > 0)
    .join('/');
  return `/${joined}`;
}

function readMetadata<T>(key: string, ...targets: unknown[]): T | undefined {
  for (const target of targets) {
    if (!target) {
      continue;
    }
    const value = Reflect.getMetadata(key, target) as T | undefined;
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/**
 * Lists every GET route without path parameters that the running application
 * registers, grouped by the Nest module that owns the controller.
 */
export function discoverParameterlessGetRoutes(
  app: INestApplication,
): DiscoveredRoute[] {
  const container = app.get(ModulesContainer);
  const routes = new Map<string, DiscoveredRoute>();

  for (const nestModule of container.values()) {
    for (const wrapper of nestModule.controllers.values()) {
      const controller = wrapper.metatype as Type<unknown> | null;
      if (!controller?.prototype) {
        continue;
      }

      const controllerPath = firstPath(
        Reflect.getMetadata(PATH_METADATA, controller),
      );
      const prototype = controller.prototype as Record<string, unknown>;

      for (const handlerName of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[handlerName];
        if (typeof handler !== 'function') {
          continue;
        }

        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (method !== RequestMethod.GET) {
          continue;
        }

        const path = joinPath(
          controllerPath,
          firstPath(Reflect.getMetadata(PATH_METADATA, handler)),
        );
        if (path.includes(':') || path.includes('*')) {
          continue;
        }

        const key = `GET ${path}`;
        if (routes.has(key)) {
          continue;
        }

        routes.set(key, {
          module: nestModule.metatype?.name ?? 'UnknownModule',
          controller: controller.name,
          handler: handlerName,
          method: 'GET',
          path,
          isPublic:
            readMetadata<boolean>(IS_PUBLIC_KEY, handler, controller) === true,
          tenantOptional:
            readMetadata<boolean>(TENANT_OPTIONAL_KEY, handler, controller) ===
            true,
        });
      }
    }
  }

  return [...routes.values()].sort((a, b) =>
    a.module === b.module
      ? a.path.localeCompare(b.path)
      : a.module.localeCompare(b.module),
  );
}
