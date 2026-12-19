import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';
import { Moon, Sun, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTheme } from '@/lib/theme';

export interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: () => (
    <div className="p-10 text-center text-muted-foreground">
      Seite nicht gefunden.{' '}
      <Link to="/flows" className="underline">
        Zu den Flows
      </Link>
    </div>
  ),
});

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Farbschema wechseln"
          onClick={() => setTheme(next)}
        >
          {theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{theme === 'dark' ? 'Hell' : 'Dunkel'}</TooltipContent>
    </Tooltip>
  );
}

function RootLayout() {
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-4 border-b px-4">
        <Link to="/flows" className="flex items-center gap-2 font-semibold">
          <Workflow className="size-5 text-brand" />
          Flowit
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Link
            to="/flows"
            activeOptions={{ exact: true }}
            className="rounded-md px-2 py-1 text-muted-foreground hover:text-foreground data-[status=active]:text-foreground"
          >
            Flows
          </Link>
        </nav>
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
      <Toaster position="bottom-right" />
    </div>
  );
}
