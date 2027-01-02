import type { INestApplication, Type } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { getMetadataStorage } from 'class-validator';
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

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type DiscoveredEndpoint = Omit<DiscoveredRoute, 'method'> & {
  method: HttpMethod;
  /** Names of the `:param` segments, in path order. */
  params: string[];
  /** The handler declares a `@Body()` argument. */
  readsBody: boolean;
  /**
   * Body properties the handler validates (`@Body('x')` names or the
   * class-validator properties of its body DTO); `null` when unknown.
   */
  bodyFields: string[] | null;
  /** The body is a class DTO validated by the global ValidationPipe. */
  bodyDto: boolean;
  /** That class, when there is one. */
  bodyType: Type<object> | null;
  /** Query properties the handler reads or validates. */
  queryFields: string[];
};

const PRIMITIVE_TYPES = new Set<unknown>([
  String,
  Number,
  Boolean,
  Object,
  Array,
]);

function validatedProperties(type: unknown): string[] {
  if (typeof type !== 'function' || PRIMITIVE_TYPES.has(type)) {
    return [];
  }
  const metadatas = getMetadataStorage().getTargetValidationMetadatas(
    type,
    '',
    false,
    false,
  );
  return [...new Set(metadatas.map((metadata) => metadata.propertyName))];
}

type RouteArgument = { index: number; data?: unknown };

function describeInputs(
  controller: Type<unknown>,
  handlerName: string,
): Pick<
  DiscoveredEndpoint,
  'readsBody' | 'bodyFields' | 'bodyDto' | 'bodyType' | 'queryFields'
> {
  const args = (Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controller,
    handlerName,
  ) ?? {}) as Record<string, RouteArgument>;
  const paramTypes = (Reflect.getMetadata(
    'design:paramtypes',
    controller.prototype as object,
    handlerName,
  ) ?? []) as unknown[];

  let readsBody = false;
  let bodyShapeKnown = false;
  let bodyDto = false;
  let bodyType: Type<object> | null = null;
  const bodyFields = new Set<string>();
  const queryFields = new Set<string>();

  for (const [key, argument] of Object.entries(args)) {
    const type = Number(key.split(':')[0]);
    const name =
      typeof argument.data === 'string' && argument.data.length > 0
        ? argument.data
        : null;
    if (type === Number(RouteParamtypes.BODY)) {
      readsBody = true;
      const fields = name
        ? [name]
        : validatedProperties(paramTypes[argument.index]);
      if (fields.length > 0) {
        bodyShapeKnown = true;
        if (name === null) {
          bodyDto = true;
          bodyType = paramTypes[argument.index] as Type<object>;
        }
        fields.forEach((field) => bodyFields.add(field));
      }
    } else if (type === Number(RouteParamtypes.QUERY)) {
      (name ? [name] : validatedProperties(paramTypes[argument.index])).forEach(
        (field) => queryFields.add(field),
      );
    }
  }

  return {
    readsBody,
    bodyFields: bodyShapeKnown ? [...bodyFields].sort() : null,
    bodyDto,
    bodyType,
    queryFields: [...queryFields].sort(),
  };
}

const HTTP_METHODS = new Map<RequestMethod, HttpMethod>([
  [RequestMethod.GET, 'GET'],
  [RequestMethod.POST, 'POST'],
  [RequestMethod.PUT, 'PUT'],
  [RequestMethod.PATCH, 'PATCH'],
  [RequestMethod.DELETE, 'DELETE'],
]);

const scanner = new MetadataScanner();

/**
 * Os métodos do controller, com os que ele herda. O Nest publica as rotas
 * herdadas; deixá-las de fora escondia delas os testes que usam esta lista.
 */
const handlerNames = (prototype: object) =>
  scanner.getAllMethodNames(prototype);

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

      for (const handlerName of handlerNames(prototype)) {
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

/**
 * Lists every route of the running application for the methods that carry
 * client input (GET, POST, PUT, PATCH, DELETE), with or without path
 * parameters. Wildcard routes are left out: they have no fixed shape to fuzz.
 */
export function discoverEndpoints(app: INestApplication): DiscoveredEndpoint[] {
  const container = app.get(ModulesContainer);
  const endpoints = new Map<string, DiscoveredEndpoint>();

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

      for (const handlerName of handlerNames(prototype)) {
        const handler = prototype[handlerName];
        if (typeof handler !== 'function') {
          continue;
        }

        const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        const method =
          requestMethod === undefined
            ? undefined
            : HTTP_METHODS.get(requestMethod);
        if (!method) {
          continue;
        }

        const path = joinPath(
          controllerPath,
          firstPath(Reflect.getMetadata(PATH_METADATA, handler)),
        );
        if (path.includes('*')) {
          continue;
        }

        const key = `${method} ${path}`;
        if (endpoints.has(key)) {
          continue;
        }

        endpoints.set(key, {
          module: nestModule.metatype?.name ?? 'UnknownModule',
          controller: controller.name,
          handler: handlerName,
          method,
          path,
          params: path
            .split('/')
            .filter((segment) => segment.startsWith(':'))
            .map((segment) => segment.slice(1).replace(/\?$/, '')),
          ...describeInputs(controller, handlerName),
          isPublic:
            readMetadata<boolean>(IS_PUBLIC_KEY, handler, controller) === true,
          tenantOptional:
            readMetadata<boolean>(TENANT_OPTIONAL_KEY, handler, controller) ===
            true,
        });
      }
    }
  }

  return [...endpoints.values()].sort((a, b) =>
    a.module === b.module
      ? a.path === b.path
        ? a.method.localeCompare(b.method)
        : a.path.localeCompare(b.path)
      : a.module.localeCompare(b.module),
  );
}
