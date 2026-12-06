"use strict";

(() => {
  const sidebar = document.querySelector(".sidebar");
  const nav = sidebar.querySelector("nav");
  const compact = matchMedia("(max-width: 690px)");
  const toggle = document.createElement("button");
  const signOut = document.getElementById("sign-out");
  const main = document.getElementById("main");
  let desktopCollapsed = false;
  let mobileOpen = false;

  nav.id = "profile-navigation";
  toggle.type = "button";
  toggle.className = "nav-toggle";
  toggle.setAttribute("aria-controls", nav.id);
  toggle.textContent = "☰";
  sidebar.querySelector(".brand").append(toggle);
  main.tabIndex = -1;
  document.querySelector(".skip").addEventListener("click", (event) => {
    event.preventDefault();
    main.focus();
  });

  function sync() {
    const expanded = compact.matches ? mobileOpen : !desktopCollapsed;
    document.body.classList.toggle("nav-collapsed", !compact.matches && !expanded);
    sidebar.classList.toggle("nav-open", compact.matches && expanded);
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-label", expanded ? "Recolher menu" : "Expandir menu");
  }

  toggle.addEventListener("click", () => {
    if (compact.matches) mobileOpen = !mobileOpen;
    else desktopCollapsed = !desktopCollapsed;
    sync();
  });
  compact.addEventListener("change", () => {
    if (compact.matches && nav.contains(document.activeElement)) mobileOpen = true;
    sync();
  });
  sidebar.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && compact.matches && mobileOpen) {
      mobileOpen = false;
      sync();
      toggle.focus();
    }
  });

  function icon(text) {
    const node = document.createElement("span");
    node.className = "nav-symbol";
    node.setAttribute("aria-hidden", "true");
    node.textContent = text;
    return node;
  }

  function label(text) {
    const node = document.createElement("span");
    node.className = "nav-label";
    node.textContent = text;
    return node;
  }

  function markCurrent() {
    const hash = location.pathname === "/gestao" && location.hash === "#inicio" ? "" : location.hash;
    const path = location.pathname + hash;
    for (const link of nav.querySelectorAll("a")) {
      const current = link.getAttribute("href") === path;
      link.classList.toggle("active", current);
      if (current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  window.addEventListener("hashchange", markCurrent);
  window.naapNavigation = (profile) => {
    const groups = profile.general_admin ? [
      ["Gestão", [
        ["/gestao", "Visão geral", "▦"],
        ["/gestao#acessos", "Pessoas e acessos", "◎"],
        ["/gestao#grupos", "Grupos e usuários", "♧"],
        ["/gestao#administradores", "Administradores", "◈"],
        ["/gestao#cadastros", "Municípios e entidades", "◇"],
      ]],
      ["Operação", [["/perfil/licitacoes", "Consulta de licitações", "≡"]]],
    ] : [
      ["Operação", [
        ["/perfil#carteiras", "Minhas Carteiras", "▤"],
        ["/perfil/licitacoes", "Consulta de licitações", "≡"],
      ]],
    ];
    if (profile.team_lead) {
      groups.unshift(["Equipe", [["/perfil/equipe", "Minha equipe", "♧"]]]);
    }
    if (profile.temporary_admin) {
      groups.push(["Laboratório", [["/administracao", "Administração temporária", "♧"]]]);
    }
    groups.push(["Conta", [["/perfil", "Meu perfil", "○"]]]);
    nav.replaceChildren();
    for (const [title, links] of groups) {
      const section = document.createElement("div");
      section.className = "nav-section";
      const heading = label(title);
      heading.classList.add("nav-section-label");
      section.append(heading);
      for (const [href, text, symbol] of links) {
        const link = document.createElement("a");
        link.href = href;
        link.title = text;
        link.append(icon(symbol), label(text));
        link.addEventListener("click", () => {
          if (!compact.matches) return;
          mobileOpen = false;
          sync();
          if (link.pathname === location.pathname) {
            const target = document.getElementById(link.hash.slice(1));
            if (target?.matches("section")) {
              target.tabIndex = -1;
              target.focus();
            } else {
              toggle.focus();
            }
          }
        });
        section.append(link);
      }
      nav.append(section);
    }
    signOut.classList.add("nav-sign-out");
    signOut.title = "Sair";
    signOut.replaceChildren(icon("↪"), label("Sair"));
    nav.lastElementChild.append(signOut);
    markCurrent();
    sidebar.classList.add("nav-ready");
    sync();
  };
  sync();
})();
