"""Static AST safety policy for sand3d programs, ported from `comfyui-dust/execute/policy.py`.

Validates untrusted sand3d Python source purely from its syntax tree without
executing it or importing `bpy`.
"""
from __future__ import annotations

import ast
import string
from collections import Counter
from dataclasses import dataclass, field

MAX_SOURCE_CHARS = 1_000_000
MAX_NODES = 400_000

ALLOWED_MODULES = frozenset({
    "sand3d", "sky3d", "math", "cmath", "random", "numpy", "mathutils",
    "itertools", "functools", "collections", "colorsys", "statistics", "bisect", "heapq", "copy",
    "__future__",
})

SAND3D_PUBLIC = frozenset({
    "rect", "circle", "ellipse", "slot", "polygon", "poly", "arc", "tangent_arc", "spline",
    "superellipse", "station", "text", "offset", "stroke", "wrap", "mirror",
    "extrude", "revolve", "sweep", "loft", "body", "hull", "field", "noise", "waves", "fill", "wire",
    "helix", "spiral", "box", "cylinder", "tube", "cone", "sphere", "wedge", "torus", "dome",
    "cut", "join", "intersect", "split", "delete", "copy", "hole", "pocket", "merge", "scale",
    "fillet", "chamfer", "soften", "shell", "dent", "lay", "blend", "displace", "bend", "twist", "taper",
    "Frame", "Frames", "bbox", "local", "at", "transform", "grid", "ring", "along", "phyllotaxis",
    "branches", "vary", "scatter", "snap", "gear", "knurl", "thread", "tufts", "material", "smooth",
    "light", "joint", "pose", "seat", "group", "assembly", "attach", "Handle", "empty_scene", "units",
    "facets", "pattern", "texture", "unwrap",
})
SAND3D_DENIED = frozenset({"export", "fingerprint"})

SAFE_DUNDER_ATTRIBUTES = frozenset({"__name__", "__init__"})
SAFE_DUNDER_DEFS = frozenset({
    "__init__", "__repr__", "__str__", "__eq__", "__ne__", "__hash__", "__lt__", "__le__", "__gt__",
    "__ge__", "__len__", "__iter__", "__next__", "__getitem__", "__contains__", "__call__",
    "__add__", "__radd__", "__sub__", "__rsub__", "__mul__", "__rmul__", "__truediv__",
    "__neg__", "__bool__", "__enter__", "__exit__", "__post_init__",
})

NUMPY_DENIED = frozenset({
    "load", "loads", "save", "savez", "savez_compressed", "loadtxt", "savetxt", "genfromtxt",
    "fromfile", "tofile", "fromregex", "memmap", "DataSource", "dump", "dumps", "lib", "ctypeslib",
    "f2py", "distutils", "testing", "rec", "ma", "char", "core", "show_config", "show_runtime",
    "get_include", "info", "lookfor", "source", "who", "add_docstring", "add_newdoc", "from_dlpack",
    "frompyfunc", "vectorize", "piecewise", "apply_along_axis", "apply_over_axes", "set_printoptions",
    "printoptions", "seterrcall", "geterrcall",
})

DENIED_ATTRIBUTES = frozenset({
    "gi_frame", "gi_code", "gi_yieldfrom", "cr_frame", "cr_code", "cr_await", "ag_frame", "ag_code",
    "ag_await", "f_globals", "f_locals", "f_builtins", "f_back", "f_code", "f_trace", "tb_frame",
    "tb_next", "co_code", "co_consts", "co_names", "func_globals", "mro",
    "format_map", "attrgetter", "methodcaller",
    "system", "popen", "spawnl", "spawnv", "execv", "execve", "open", "environ", "getenv",
    "putenv", "modules", "builtins", "import_module", "loader", "globals", "locals",
    "ctypes", "tofile", "dump", "dumps",
    "driver_add", "driver_remove", "drivers", "driver", "animation_data", "animation_data_create",
    "as_module", "save", "save_render", "pack", "unpack", "packed_file", "packed_files",
    "filepath", "filepath_raw", "filepath_from_user", "directory", "library", "libraries",
    "make_local", "path_resolve", "as_pointer", "rna_type", "bl_rna", "sequence_editor",
    "sequence_editor_create", "strips", "sequences", "modifiers", "node_tree", "node_groups",
    "cache_file", "point_cache", "users_scene", "handlers", "app", "ops", "context", "texts",
})

DENIED_BUILTINS = frozenset({
    "open", "exec", "eval", "compile", "__import__", "globals", "locals", "vars", "dir", "input",
    "breakpoint", "help", "setattr", "delattr", "memoryview", "exit", "quit", "copyright",
    "credits", "license", "__build_class__", "__loader__", "__spec__", "__builtins__",
})

ALL_DENIED_NAMES = DENIED_ATTRIBUTES | SAND3D_DENIED | NUMPY_DENIED | {"format"}


@dataclass
class Sand3DPolicyVerdict:
    ok: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    imports: list[str] = field(default_factory=list)
    form: str = "parts"
    node_count: int = 0


def _bindings(nodes: list[ast.AST]):
    for node in nodes:
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            yield node.id
        elif isinstance(node, ast.arg):
            yield node.arg
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            yield node.name
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                yield (alias.asname or alias.name).split(".")[0]
        elif isinstance(node, ast.ExceptHandler) and node.name:
            yield node.name


def _format_fields_safe(template: str) -> bool:
    try:
        for _, name, spec, _ in string.Formatter().parse(template):
            for part in (name or "", spec or ""):
                if "." in part or "[" in part or "{" in part:
                    return False
    except ValueError:
        return False
    return True


def _check_attribute(name: str, owner: str | None = None) -> str | None:
    if name in SAFE_DUNDER_ATTRIBUTES:
        return None
    if name.startswith("_"):
        return f"attribute '{name}' starts with an underscore"
    if name in DENIED_ATTRIBUTES:
        return f"attribute '{name}' is not available to programs"
    if owner == "numpy" and name in NUMPY_DENIED:
        return f"numpy.{name} reads or writes files or runs foreign code"
    if owner == "sand3d" and name in SAND3D_DENIED:
        return f"sand3d.{name} touches files; export is handled by the host"
    if owner == "sand3d" and name not in SAND3D_PUBLIC:
        return f"sand3d.{name} is not part of the sand3d public vocabulary"
    return None


def _dynamic_name_reason(arg: ast.AST | None) -> str | None:
    if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
        if arg.value in ALL_DENIED_NAMES:
            return f"'{arg.value}' is not available to programs"
        return _check_attribute(arg.value)
    prefix: str | None = None
    node = arg
    while isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        node = node.left
    if isinstance(node, ast.Constant) and isinstance(node.value, str) and node is not arg:
        prefix = node.value
    elif isinstance(arg, ast.JoinedStr) and arg.values and isinstance(arg.values[0], ast.Constant):
        if isinstance(arg.values[0].value, str):
            prefix = arg.values[0].value
    if not prefix:
        return "computed name without a literal prefix"
    if prefix.startswith("_"):
        return "name starts with an underscore"
    if any(name.startswith(prefix) for name in ALL_DENIED_NAMES):
        return f"computed name starting with '{prefix}' could reach a refused attribute"
    return None


def check_sand3d_program(source: str) -> Sand3DPolicyVerdict:
    """Validate `source` against the comfyui-dust static AST policy."""
    if not isinstance(source, str) or not source.strip():
        return Sand3DPolicyVerdict(ok=False, errors=["program is empty"])
    if len(source) > MAX_SOURCE_CHARS:
        return Sand3DPolicyVerdict(ok=False, errors=[f"program exceeds {MAX_SOURCE_CHARS} characters"])
    if "\x00" in source:
        return Sand3DPolicyVerdict(ok=False, errors=["program contains a NUL byte"])

    try:
        tree = ast.parse(source, filename="program.py", mode="exec")
    except SyntaxError as error:
        return Sand3DPolicyVerdict(ok=False, errors=[f"syntax error line {error.lineno}: {error.msg}"])
    except (ValueError, MemoryError, RecursionError) as error:
        return Sand3DPolicyVerdict(ok=False, errors=[f"program cannot be parsed: {type(error).__name__}"])

    nodes = list(ast.walk(tree))
    if len(nodes) > MAX_NODES:
        return Sand3DPolicyVerdict(ok=False, errors=[f"program has more than {MAX_NODES} syntax nodes"])

    has_top_def = any(isinstance(n, ast.FunctionDef) for n in tree.body)
    verdict = Sand3DPolicyVerdict(
        ok=True,
        form="parts" if has_top_def else "flat",
        node_count=len(nodes),
    )
    bound = Counter(_bindings(nodes))
    called = {id(node.func) for node in nodes if isinstance(node, ast.Call)}
    modules: dict[str, str] = {}
    imports: set[str] = set()

    def refuse(node: ast.AST, text: str) -> None:
        verdict.errors.append(f"line {getattr(node, 'lineno', '?')}: {text}")

    for node in nodes:
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                imports.add(top)
                if top not in ALLOWED_MODULES:
                    refuse(node, f"import of '{alias.name}' is not allowed")
                elif "." in alias.name and not (top == "numpy" and alias.name in ("numpy.random", "numpy.linalg")):
                    refuse(node, f"import of submodule '{alias.name}' is not allowed")
                else:
                    modules[(alias.asname or alias.name).split(".")[0]] = top
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            top = module.split(".")[0]
            imports.add(top)
            if node.level:
                refuse(node, "relative import is not allowed")
            elif top not in ALLOWED_MODULES:
                refuse(node, f"import from '{module}' is not allowed")
            elif module != top and module not in ("numpy.random", "numpy.linalg"):
                refuse(node, f"import from submodule '{module}' is not allowed")
            for alias in node.names:
                if alias.name == "*":
                    refuse(node, f"'from {module} import *' is not allowed; import names explicitly")
                    continue
                reason = _check_attribute(alias.name, "sand3d" if top == "sky3d" else top)
                if reason:
                    refuse(node, reason)
        elif isinstance(node, ast.Attribute):
            owner = None
            if isinstance(node.value, ast.Name) and node.value.id in modules:
                raw_owner = modules[node.value.id]
                owner = "sand3d" if raw_owner == "sky3d" else raw_owner
            if (
                node.attr == "format"
                and isinstance(node.value, ast.Constant)
                and isinstance(node.value.value, str)
            ):
                if not _format_fields_safe(node.value.value):
                    refuse(node, "str.format template reaches attributes or items")
                continue
            if node.attr == "format":
                refuse(node, "str.format on a computed template is not allowed; use an f-string")
                continue
            reason = _check_attribute(node.attr, owner)
            if reason:
                refuse(node, reason)
        elif isinstance(node, ast.Name):
            if (
                node.id in ("getattr", "hasattr", "type")
                and node.id not in bound
                and id(node) not in called
            ):
                refuse(node, f"'{node.id}' may only be called directly")
            if node.id.startswith("__"):
                refuse(node, f"name '{node.id}' is not available to programs")
            elif node.id in DENIED_BUILTINS and node.id not in bound:
                refuse(node, f"builtin '{node.id}' is not available to programs")
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            if node.name.startswith("__") and not (
                node.name in SAFE_DUNDER_DEFS and isinstance(node, ast.FunctionDef)
            ):
                refuse(node, f"definition '{node.name}' is not allowed")
            if isinstance(node, ast.AsyncFunctionDef):
                refuse(node, "async functions are not allowed")
        elif isinstance(node, ast.arg) and node.arg.startswith("__"):
            refuse(node, f"parameter '{node.arg}' is not allowed")
        elif isinstance(node, ast.keyword) and node.arg and node.arg.startswith("__"):
            refuse(node, f"keyword '{node.arg}' is not allowed")
        elif isinstance(node, (ast.Await, ast.AsyncFor, ast.AsyncWith)):
            refuse(node, "async code is not allowed")
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            for name in node.names:
                if name.startswith("__"):
                    refuse(node, f"name '{name}' is not allowed")
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            func = node.func
            if func.id in ("getattr", "hasattr") and func.id not in bound:
                reason = _dynamic_name_reason(node.args[1] if len(node.args) > 1 else None)
                expected_args = (2, 3) if func.id == "getattr" else (2,)
                if reason or len(node.args) not in expected_args or node.keywords:
                    refuse(node, f"{func.id}() needs a literal attribute name ({reason or 'bad arguments'})")
            if func.id == "type" and "type" not in bound and (len(node.args) != 1 or node.keywords):
                refuse(node, "type() takes one argument here; it does not build classes")

    verdict.imports = sorted(imports)
    verdict.ok = len(verdict.errors) == 0
    return verdict
