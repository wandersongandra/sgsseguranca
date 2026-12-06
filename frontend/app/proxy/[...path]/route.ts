import { handleProxyRequest } from '@/lib/proxy/backend-proxy';

export const runtime = 'nodejs';

type ProxyRouteContext = {
  params: Promise<{ path: string[] }>;
};

async function proxyRequest(request: Request, context: ProxyRouteContext): Promise<Response> {
  const { path } = await context.params;
  return handleProxyRequest(request, path ?? []);
}

export async function GET(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function POST(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function PUT(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function PATCH(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function DELETE(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function OPTIONS(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}

export async function HEAD(request: Request, context: ProxyRouteContext) {
  return proxyRequest(request, context);
}
