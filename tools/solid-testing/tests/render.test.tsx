import { useLocation, useParams, type RouteSectionProps } from "@solidjs/router";
import { type JSX } from "@solidjs/web";
import { createContext, createSignal, useContext } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { cleanup, fireEvent, render, screen, waitFor } from "../src/index";
import { renderAt } from "../src/router";

afterEach(cleanup);

const Label = createContext("no wrapper");

function Wrapper(props: { children: JSX.Element }) {
  return <Label value="wrapped">{props.children}</Label>;
}

function Item() {
  const params = useParams();
  const label = useContext(Label);
  return (
    <p data-testid="item">
      item {params.id} {label}
    </p>
  );
}

describe("render", () => {
  it("draws the tree where screen finds it", () => {
    render(() => <button type="button">Save</button>);
    expect(screen.getByRole("button").textContent).toBe("Save");
  });

  it("binds queries to the container it drew into", () => {
    const { getByText, container } = render(() => <span>inside</span>);
    expect(getByText("inside").parentElement).toBe(container);
  });

  it("draws into a container it is given", () => {
    const own = document.body.appendChild(document.createElement("section"));
    const { container, baseElement } = render(() => <span>given</span>, { container: own });
    expect(container).toBe(own);
    expect(baseElement).toBe(own);
    expect(own.textContent).toBe("given");
    own.remove();
  });

  it("unmount removes what it drew", () => {
    const { unmount } = render(() => <button type="button">Save</button>);
    unmount();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("cleanup empties document.body", () => {
    render(() => <p>one</p>);
    render(() => <p>two</p>);
    cleanup();
    expect(document.body.innerHTML).toBe("");
  });

  it("wraps the tree in wrapper", () => {
    render(() => <p>{useContext(Label)}</p>, { wrapper: Wrapper });
    expect(screen.getByText("wrapped")).toBeTruthy();
  });

  it("shows a click's result when fireEvent.click returns", () => {
    function Counter() {
      const [count, setCount] = createSignal(0);
      return (
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          clicked {count()}
        </button>
      );
    }
    render(() => <Counter />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("clicked 1");
  });

  it("shows an event's result when the plain fireEvent(element, event) form returns", () => {
    function Counter() {
      const [count, setCount] = createSignal(0);
      return (
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          clicked {count()}
        </button>
      );
    }
    render(() => <Counter />);
    fireEvent(screen.getByRole("button"), new MouseEvent("click", { bubbles: true }));
    expect(screen.getByRole("button").textContent).toBe("clicked 1");
  });

  it("draws a lone 0 as the text 0", () => {
    const [count] = createSignal(0);
    render(() => <p data-testid="count">{count()}</p>);
    expect(screen.getByTestId("count").textContent).toBe("0");
  });
});

describe("renderAt", () => {
  it("mounts the route that matches the path, with its params", () => {
    renderAt("/a/1", [{ path: "/a/:id", component: Item }]);
    expect(screen.getByTestId("item").textContent).toBe("item 1 no wrapper");
  });

  it("puts root inside the router, so it can read the location", () => {
    function Root(props: RouteSectionProps) {
      const location = useLocation();
      return (
        <main>
          <h1>at {location.pathname}</h1>
          {props.children}
        </main>
      );
    }
    renderAt("/a/1", [{ path: "/a/:id", component: Item }], { root: Root });
    expect(screen.getByRole("heading").textContent).toBe("at /a/1");
    expect(screen.getByTestId("item").textContent).toBe("item 1 no wrapper");
  });

  it("puts wrapper outside the router", () => {
    renderAt("/a/1", [{ path: "/a/:id", component: Item }], { wrapper: Wrapper });
    expect(screen.getByTestId("item").textContent).toBe("item 1 wrapped");
  });

  it("re-renders on history.set, and history.get returns the new path", async () => {
    const { history } = renderAt("/a/1", [{ path: "/a/:id", component: Item }]);
    expect(history.get()).toBe("/a/1");
    history.set({ value: "/a/2" });
    expect(history.get()).toBe("/a/2");
    await waitFor(() => expect(screen.getByTestId("item").textContent).toBe("item 2 no wrapper"));
  });
});
