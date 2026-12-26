// Reads a composed WebGL2 shader as a card's compiler does, for what joining pieces of text can
// break: a name declared twice in one scope, a name used where nothing declares it, and a call to
// a function that is not there yet, is hidden by a variable or takes another number of arguments.
// It does not work out types: only a real compile finds a wrong one.

// Built-in functions of GLSL ES 3.00, by the numbers of arguments they take.
const BUILT_IN = new Map(
  Object.entries({
    1: "radians degrees sin cos tan asin acos sinh cosh tanh asinh acosh atanh exp log exp2 log2 sqrt inversesqrt abs sign floor trunc round roundEven ceil fract isnan isinf floatBitsToInt floatBitsToUint intBitsToFloat uintBitsToFloat packSnorm2x16 unpackSnorm2x16 packUnorm2x16 unpackUnorm2x16 packHalf2x16 unpackHalf2x16 length normalize transpose determinant inverse any all not dFdx dFdy fwidth",
    2: "pow mod modf min max step distance dot cross reflect matrixCompMult outerProduct lessThan lessThanEqual greaterThan greaterThanEqual equal notEqual textureSize",
    3: "clamp mix smoothstep faceforward refract textureLod texelFetch textureProjLod",
    4: "textureGrad textureLodOffset texelFetchOffset textureProjGrad textureProjLodOffset",
    5: "textureGradOffset textureProjGradOffset",
    "1,2": "atan",
    "2,3": "texture textureProj",
    "3,4": "textureOffset textureProjOffset",
  }).flatMap(([counts, names]) =>
    names.split(" ").map((name) => [name, counts.split(",").map(Number)]),
  ),
);
const BUILT_IN_VALUES = new Set(
  "gl_Position gl_PointSize gl_VertexID gl_InstanceID gl_FragCoord gl_FrontFacing gl_FragDepth gl_PointCoord gl_MaxVertexAttribs gl_MaxVertexUniformVectors gl_MaxVaryingVectors gl_MaxVertexTextureImageUnits gl_MaxCombinedTextureImageUnits gl_MaxTextureImageUnits gl_MaxFragmentUniformVectors gl_MaxDrawBuffers".split(
    " ",
  ),
);
const TYPES = new Set(
  "void bool int uint float vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler2D sampler3D samplerCube sampler2DArray sampler2DShadow samplerCubeShadow sampler2DArrayShadow isampler2D isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray".split(
    " ",
  ),
);
const QUALIFIERS = new Set(
  "const uniform in out inout flat smooth centroid invariant highp mediump lowp".split(" "),
);
const KEYWORDS = new Set(
  "if else for while do switch case default return break continue discard true false struct precision layout".split(
    " ",
  ),
);
const WORD = /^[A-Za-z_]\w*$/;

const lex = (text) =>
  text.match(
    /[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[uUfF]?|<<=|>>=|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|\S/g,
  ) ?? [];

// The text after the preprocessor, as [token, line] pairs. Lines are counted as the card counts them.
export function preprocess(source, defines = {}) {
  const macros = new Map(
      Object.entries({ GL_ES: "1", __VERSION__: "300", ...defines }).map(([name, body]) => [
        name,
        { body: lex(String(body)) },
      ]),
    ),
    out = [],
    branches = [];
  // Comments go, their line breaks stay.
  const lines = source
    .replace(/\\\r?\n/g, "")
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, "") || " ")
    .split("\n");
  // `next` hands over more tokens where a macro's arguments run over the line's end.
  function expand(tokens, busy = new Set(), next = () => null) {
    const done = [];
    for (let i = 0; i < tokens.length; i++) {
      const macro = busy.has(tokens[i]) ? null : macros.get(tokens[i]);
      if (!macro) {
        done.push(tokens[i]);
        continue;
      }
      const inside = new Set(busy).add(tokens[i]);
      if (!macro.args) {
        const body = expand(macro.body, inside);
        // (It may end in the name of a macro whose arguments follow it.)
        if (macros.get(body.at(-1))?.args) {
          tokens = [...body, ...tokens.slice(i + 1)];
          i = -1;
        } else done.push(...body);
        continue;
      }
      for (let more; i + 1 >= tokens.length && (more = next());) tokens = [...tokens, ...more];
      if (tokens[i + 1] !== "(") {
        done.push(tokens[i]);
        continue;
      }
      const args = [[]];
      let depth = 1,
        at = i + 2;
      for (; depth; at++) {
        if (at >= tokens.length) {
          const more = next();
          if (!more) throw new Error(`the macro ${tokens[i]} is never closed`);
          tokens = [...tokens, ...more];
          at--;
          continue;
        }
        const token = tokens[at];
        if (token === "(") depth++;
        else if (token === ")") depth--;
        if (!depth) break;
        if (token === "," && depth === 1) args.push([]);
        else args.at(-1).push(token);
      }
      if (macro.args.length !== args.length && !(macro.args.length === 0 && !args[0].length))
        throw new Error(
          `the macro ${tokens[i]} takes ${macro.args.length} arguments, not ${args.length}`,
        );
      const given = args.map((arg) => expand(arg, busy));
      done.push(
        ...expand(
          macro.body.flatMap((token) => {
            const k = macro.args.indexOf(token);
            return k < 0 ? [token] : given[k];
          }),
          inside,
        ),
      );
      i = at;
    }
    return done;
  }
  const holds = (text) => {
    const known = lex(
      text.replace(/\bdefined\s*(?:\(\s*(\w+)\s*\)|(\w+))/g, (_, a, b) =>
        macros.has(a ?? b) ? "1" : "0",
      ),
    );
    const plain = expand(known)
      .map((token) => (WORD.test(token) ? "0" : token.replace(/[uU]$/, "")))
      .join(" ");
    if (!/^[\d\s()!&|<>=+\-*/%.^~]+$/.test(plain)) throw new Error(`#if ${text}`);
    return Boolean(Function(`return (${plain})`)());
  };
  const live = () => branches.every(({ on }) => on);
  for (let n = 0; n < lines.length; n++) {
    const [, word, rest] = /^\s*#\s*(\w*)\s*(.*?)\s*$/.exec(lines[n]) ?? [];
    if (word === undefined) {
      if (!live()) continue;
      const line = n + 1,
        more = () => (n + 1 < lines.length && !/^\s*#/.test(lines[n + 1]) ? lex(lines[++n]) : null);
      out.push(...expand(lex(lines[n]), new Set(), more).map((token) => [token, line]));
    } else if (/^if/.test(word)) {
      const on =
        live() &&
        (word === "if" ? holds(rest) : macros.has(rest.split(/\s/)[0]) === (word === "ifdef"));
      branches.push({ on, taken: on || !live() });
    } else if (word === "elif" || word === "else") {
      const branch = branches.at(-1);
      // (`taken` holds from the start inside a branch that is off.)
      branch.on = !branch.taken && (word === "else" || holds(rest));
      branch.taken ||= branch.on;
    } else if (word === "endif") branches.pop();
    else if (!live()) continue;
    else if (word === "define") {
      const [, name, args, body] = /^(\w+)(?:\(([^)]*)\))?\s*(.*)$/.exec(rest);
      macros.set(name, {
        body: lex(body),
        args: args === undefined ? null : args.trim() ? args.split(",").map((a) => a.trim()) : [],
      });
    } else if (word === "undef") macros.delete(rest);
    else if (word === "error") throw new Error(`line ${n + 1}: #error ${rest}`);
  }
  if (branches.length) throw new Error("an #if is never closed");
  return out;
}

// Every fault of a shader's text, as "line: what". `defines` stands for the names a renderer's
// own prefix would define; `known` for values it would declare.
export function glslFaults(source, { defines = {}, known = [] } = {}) {
  let tokens;
  try {
    tokens = preprocess(source, defines);
  } catch (error) {
    return [error.message];
  }
  const faults = [],
    globals = new Map(known.map((name) => [name, { kind: "value" }])),
    scopes = [globals];
  let i = 0;
  const peek = (ahead = 0) => tokens[i + ahead]?.[0],
    fault = (what, at = i) => faults.push(`${tokens[Math.min(at, tokens.length - 1)][1]}: ${what}`),
    find = (name) => scopes.findLast((scope) => scope.has(name))?.get(name),
    isType = (name) => TYPES.has(name) || find(name)?.kind === "struct";
  function take(wanted) {
    if (i >= tokens.length) throw new Error("the text ends too soon");
    if (wanted && peek() !== wanted)
      throw new Error(`${tokens[i][1]}: '${peek()}' stands where '${wanted}' should`);
    return tokens[i++][0];
  }
  function declare(name, symbol, at) {
    const scope = scopes.at(-1),
      there = scope.get(name);
    if (scopes.length === 1 && (BUILT_IN.has(name) || BUILT_IN_VALUES.has(name)))
      fault(`'${name}' is built in and cannot be declared`, at);
    if (there) fault(`'${name}' is declared twice in one scope`, at);
    else scope.set(name, symbol);
  }
  const within = (work) => {
    scopes.push(new Map());
    work();
    scopes.pop();
  };
  // Reads on until one of `ends` stands at this depth, looking up each name on the way.
  function expression(...ends) {
    while (!ends.includes(peek())) {
      const at = i,
        token = take();
      if (token === "(") {
        expression(")");
        take(")");
      } else if (token === "[") {
        expression("]");
        take("]");
      } else if (token === ".") {
        // A field, or an array's length().
        take();
        if (peek() === "(") {
          take("(");
          take(")");
        }
      } else if ([")", "]", "{", "}", ";"].includes(token))
        throw new Error(`${tokens[at][1]}: '${token}' stands inside an expression`);
      else if (WORD.test(token) && token !== "true" && token !== "false") name(token, at);
    }
  }
  function name(token, at) {
    if (isType(token)) {
      // A constructor, an array's too.
      if (peek() === "[") {
        take("[");
        expression("]");
        take("]");
      }
      const given = call(),
        fields = find(token)?.fields;
      if (fields && given !== fields) fault(`'${token}' takes ${fields} values, not ${given}`, at);
      return;
    }
    const symbol = find(token);
    if (peek() !== "(") {
      if (KEYWORDS.has(token)) fault(`'${token}' stands inside an expression`, at);
      else if (!symbol && !BUILT_IN_VALUES.has(token)) fault(`'${token}' is not declared here`, at);
      else if (symbol?.kind === "function") fault(`the function '${token}' is not called`, at);
      return;
    }
    const given = call();
    if (symbol && symbol.kind !== "function")
      return fault(`'${token}' is a value here, and is called`, at);
    const counts = symbol?.counts ?? BUILT_IN.get(token);
    if (!counts) return fault(`the function '${token}' is called before it is defined`, at);
    if (!counts.includes(given))
      fault(`'${token}' takes ${counts.join(" or ")} arguments, not ${given}`, at);
  }
  // The arguments in brackets, and how many there are.
  function call() {
    take("(");
    let n = 0;
    if (peek() === "void" && peek(1) === ")") take();
    while (peek() !== ")") {
      expression(",", ")");
      n++;
      if (peek() === ",") take();
    }
    take(")");
    return n;
  }
  function qualifiers() {
    const seen = [];
    while (QUALIFIERS.has(peek()) || peek() === "layout") {
      seen.push(take());
      if (seen.at(-1) === "layout") {
        take("(");
        while (peek() !== ")") take();
        take(")");
      }
    }
    return seen;
  }
  function brackets() {
    let text = "";
    while (peek() === "[") {
      const from = i;
      take("[");
      expression("]");
      take("]");
      text += tokens
        .slice(from, i)
        .map(([token]) => token)
        .join("");
    }
    return text;
  }
  // "{ type name, name[2]; ... }": how many fields.
  function members() {
    take("{");
    const own = new Set();
    while (peek() !== "}") {
      qualifiers();
      type();
      do {
        if (peek() === ",") take();
        if (own.has(peek())) fault(`the field '${peek()}' is declared twice`);
        own.add(take());
        brackets();
      } while (peek() === ",");
      take(";");
    }
    take("}");
    return own;
  }
  function type() {
    if (peek() === "struct") {
      take();
      const at = i,
        made = peek() === "{" ? null : take(),
        fields = members().size;
      if (made) declare(made, { kind: "struct", fields }, at);
      return made ?? "struct";
    }
    if (!isType(peek())) throw new Error(`${tokens[i][1]}: '${peek()}' is no type here`);
    return take() + brackets();
  }
  // What follows a type: "a = 1., b[3], c". Each name is there from the end of its own start value.
  function declarators() {
    while (peek() !== ";") {
      const at = i,
        named = take();
      if (!WORD.test(named)) throw new Error(`${tokens[at][1]}: '${named}' is no name`);
      brackets();
      if (peek() === "=") {
        take();
        expression(",", ";");
      }
      declare(named, { kind: "value" }, at);
      if (peek() === ",") take();
    }
    take(";");
  }
  const declares = () => {
    let k = 0;
    while (QUALIFIERS.has(peek(k))) k++;
    if (k || peek() === "struct") return true;
    return isType(peek()) && (WORD.test(peek(1) ?? "") || (peek(1) === "[" && arrayType()));
  };
  const arrayType = () => {
    let k = 1;
    for (let depth = 0; ; k++) {
      if (peek(k) === "[") depth++;
      if (peek(k) === "]" && !--depth) break;
    }
    return WORD.test(peek(k + 1) ?? "");
  };
  const block = () => {
    take("{");
    while (peek() !== "}") statement();
    take("}");
  };
  // A body in the scope that is open: a loop's and a function's share theirs with what heads them.
  const body = () => (peek() === "{" ? block() : statement());
  function condition() {
    if (declares()) {
      qualifiers();
      type();
      const at = i,
        named = take();
      take("=");
      expression(";", ")");
      declare(named, { kind: "value" }, at);
    } else expression(";", ")");
  }
  function statement() {
    const token = peek();
    if (token === "{") within(block);
    else if (token === "if") {
      take();
      take("(");
      expression(")");
      take(")");
      within(body);
      if (peek() === "else") {
        take();
        within(body);
      }
    } else if (token === "for") {
      take();
      take("(");
      within(() => {
        statement();
        condition();
        take(";");
        expression(")");
        take(")");
        body();
      });
    } else if (token === "while") {
      take();
      take("(");
      within(() => {
        condition();
        take(")");
        body();
      });
    } else if (token === "do") {
      take();
      within(body);
      take("while");
      take("(");
      expression(")");
      take(")");
      take(";");
    } else if (token === "switch") {
      take();
      take("(");
      expression(")");
      take(")");
      within(block);
    } else if (token === "case" || token === "default") {
      take();
      expression(":");
      take(":");
    } else if (token === "precision") {
      while (take() !== ";");
    } else if (["return", "break", "continue", "discard"].includes(token)) {
      take();
      expression(";");
      take(";");
    } else if (declares()) {
      qualifiers();
      type();
      declarators();
    } else {
      expression(";");
      take(";");
    }
  }
  function parameters() {
    const list = [];
    take("(");
    if (peek() === "void" && peek(1) === ")") take();
    while (peek() !== ")") {
      const at = (qualifiers(), i),
        of = type(),
        nameAt = i,
        named = WORD.test(peek()) ? take() : null;
      list.push({ of: of + brackets(), named, at: named ? nameAt : at });
      if (peek() === ",") take();
    }
    take(")");
    return list;
  }
  function outside() {
    if (peek() === ";") return void take();
    if (peek() === "precision") {
      while (take() !== ";");
      return;
    }
    const seen = qualifiers();
    // "invariant gl_Position;"
    if (seen.includes("invariant") && !isType(peek())) {
      while (take() !== ";");
      return;
    }
    // "uniform Block { ... } name;"
    if (WORD.test(peek()) && peek(1) === "{" && peek() !== "struct") {
      const at = i,
        named = take(),
        fields = members();
      declare(named, { kind: "block" }, at);
      if (WORD.test(peek())) declare(take(), { kind: "value" }, i - 1);
      else for (const field of fields) declare(field, { kind: "value" }, at);
      brackets();
      take(";");
      return;
    }
    type();
    if (peek() === ";") return void take();
    if (peek(1) !== "(") return declarators();
    const at = i,
      named = take(),
      list = parameters(),
      signature = list.map(({ of }) => of).join(),
      there = globals.get(named);
    if (BUILT_IN.has(named)) fault(`'${named}' is built in and cannot be declared`, at);
    if (there && there.kind !== "function") {
      fault(`'${named}' is declared twice in one scope`, at);
    } else if (!there) globals.set(named, { kind: "function", counts: [], whole: new Set() });
    const symbol = globals.get(named);
    symbol.counts?.push(list.length);
    if (peek() === ";") return void take();
    if (symbol.whole?.has(signature))
      fault(`the function '${named}' is defined twice with the same arguments`, at);
    symbol.whole?.add(signature);
    within(() => {
      for (const own of list) if (own.named) declare(own.named, { kind: "value" }, own.at);
      block();
    });
  }
  try {
    while (i < tokens.length) outside();
    if (!globals.get("main")?.whole?.size) faults.push("there is no main()");
  } catch (error) {
    faults.push(error.message);
  }
  return [...new Set(faults)];
}
