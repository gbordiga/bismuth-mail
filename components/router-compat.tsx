import { Link as RouterLink, useLocation, useNavigate, type LinkProps } from "react-router"

export function Link({ href, ...props }: { href: string } & Omit<LinkProps, "to">) {
  return <RouterLink to={href} {...props} />
}

export function usePathname() {
  return useLocation().pathname
}

export function useRouter() {
  const navigate = useNavigate()
  return {
    push: (href: string) => navigate(href),
    replace: (href: string) => navigate(href, { replace: true }),
    back: () => navigate(-1),
  }
}
