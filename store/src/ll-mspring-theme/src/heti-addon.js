(() => {
  var __create = Object.create;
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getProtoOf = Object.getPrototypeOf;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __esm = (fn, res) => function __init() {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  };
  var __commonJS = (cb, mod) => function __require() {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
    // If the importer is in node compatibility mode or this is not an ESM
    // file that has been converted to a CommonJS file using a Babel-
    // compatible transform (i.e. "__esModule" has not been set), then set
    // "default" to the CommonJS "module.exports" for node compatibility.
    isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
    mod
  ));

  // ../../../node_modules/heti-findandreplacedomtext/src/findAndReplaceDOMText.js
  var require_findAndReplaceDOMText = __commonJS({
    "../../../node_modules/heti-findandreplacedomtext/src/findAndReplaceDOMText.js"(exports, module) {
      (function(root, factory) {
        if (typeof module === "object" && module.exports) {
          module.exports = factory();
        } else if (typeof define === "function" && define.amd) {
          define(factory);
        } else {
          root.findAndReplaceDOMText = factory();
        }
      })(exports, function factory() {
        var PORTION_MODE_RETAIN = "retain";
        var PORTION_MODE_FIRST = "first";
        var doc = document;
        var hasOwn2 = {}.hasOwnProperty;
        function escapeRegExp(s) {
          return String(s).replace(/([.*+?^=!:${}()|[\]\/\\])/g, "\\$1");
        }
        function exposed() {
          return deprecated.apply(null, arguments) || findAndReplaceDOMText.apply(null, arguments);
        }
        function deprecated(regex, node, replacement, captureGroup, elFilter) {
          if (node && !node.nodeType && arguments.length <= 2) {
            return false;
          }
          var isReplacementFunction = typeof replacement == "function";
          if (isReplacementFunction) {
            replacement = /* @__PURE__ */ (function(original) {
              return function(portion, match) {
                return original(portion.text, match.startIndex);
              };
            })(replacement);
          }
          var instance = findAndReplaceDOMText(node, {
            find: regex,
            wrap: isReplacementFunction ? null : replacement,
            replace: isReplacementFunction ? replacement : "$" + (captureGroup || "&"),
            prepMatch: function(m, mi) {
              if (!m[0]) throw "findAndReplaceDOMText cannot handle zero-length matches";
              if (captureGroup > 0) {
                var cg = m[captureGroup];
                m.index += m[0].indexOf(cg);
                m[0] = cg;
              }
              m.endIndex = m.index + m[0].length;
              m.startIndex = m.index;
              m.index = mi;
              return m;
            },
            filterElements: elFilter
          });
          exposed.revert = function() {
            return instance.revert();
          };
          return true;
        }
        function findAndReplaceDOMText(node, options) {
          return new Finder2(node, options);
        }
        exposed.NON_PROSE_ELEMENTS = {
          br: 1,
          hr: 1,
          // Media / Source elements:
          script: 1,
          style: 1,
          img: 1,
          video: 1,
          audio: 1,
          canvas: 1,
          svg: 1,
          map: 1,
          object: 1,
          // Input elements
          input: 1,
          textarea: 1,
          select: 1,
          option: 1,
          optgroup: 1,
          button: 1
        };
        exposed.NON_CONTIGUOUS_PROSE_ELEMENTS = {
          // Elements that will not contain prose or block elements where we don't
          // want prose to be matches across element borders:
          // Block Elements
          address: 1,
          article: 1,
          aside: 1,
          blockquote: 1,
          dd: 1,
          div: 1,
          dl: 1,
          fieldset: 1,
          figcaption: 1,
          figure: 1,
          footer: 1,
          form: 1,
          h1: 1,
          h2: 1,
          h3: 1,
          h4: 1,
          h5: 1,
          h6: 1,
          header: 1,
          hgroup: 1,
          hr: 1,
          main: 1,
          nav: 1,
          noscript: 1,
          ol: 1,
          output: 1,
          p: 1,
          pre: 1,
          section: 1,
          ul: 1,
          // Other misc. elements that are not part of continuous inline prose:
          br: 1,
          li: 1,
          summary: 1,
          dt: 1,
          details: 1,
          rp: 1,
          rt: 1,
          rtc: 1,
          // Media / Source elements:
          script: 1,
          style: 1,
          img: 1,
          video: 1,
          audio: 1,
          canvas: 1,
          svg: 1,
          map: 1,
          object: 1,
          // Input elements
          input: 1,
          textarea: 1,
          select: 1,
          option: 1,
          optgroup: 1,
          button: 1,
          // Table related elements:
          table: 1,
          tbody: 1,
          thead: 1,
          th: 1,
          tr: 1,
          td: 1,
          caption: 1,
          col: 1,
          tfoot: 1,
          colgroup: 1
        };
        exposed.NON_INLINE_PROSE = function(el) {
          return hasOwn2.call(exposed.NON_CONTIGUOUS_PROSE_ELEMENTS, el.nodeName.toLowerCase());
        };
        exposed.PRESETS = {
          prose: {
            forceContext: exposed.NON_INLINE_PROSE,
            filterElements: function(el) {
              return !hasOwn2.call(exposed.NON_PROSE_ELEMENTS, el.nodeName.toLowerCase());
            }
          }
        };
        exposed.Finder = Finder2;
        function Finder2(node, options) {
          if (!options.offset) {
            options.offset = 0;
          }
          var preset = options.preset && exposed.PRESETS[options.preset];
          options.portionMode = options.portionMode || PORTION_MODE_RETAIN;
          if (preset) {
            for (var i in preset) {
              if (hasOwn2.call(preset, i) && !hasOwn2.call(options, i)) {
                options[i] = preset[i];
              }
            }
          }
          this.node = node;
          this.options = options;
          this.prepMatch = options.prepMatch || this.prepMatch;
          this.reverts = [];
          this.matches = this.search();
          if (this.matches.length) {
            this.processMatches();
          }
        }
        Finder2.prototype = {
          /**
           * Searches for all matches that comply with the instance's 'match' option
           */
          search: function() {
            var match;
            var matchIndex = 0;
            var offset = 0;
            var regex = this.options.find;
            var textAggregation = this.getAggregateText();
            var matches = [];
            var self = this;
            regex = typeof regex === "string" ? RegExp(escapeRegExp(regex), "g") : regex;
            matchAggregation(textAggregation);
            function matchAggregation(textAggregation2) {
              for (var i = 0, l = textAggregation2.length; i < l; ++i) {
                var text = textAggregation2[i];
                if (typeof text !== "string") {
                  matchAggregation(text);
                  continue;
                }
                if (regex.global) {
                  while (match = regex.exec(text)) {
                    matches.push(self.prepMatch(match, matchIndex++, offset));
                  }
                } else {
                  if (match = text.match(regex)) {
                    matches.push(self.prepMatch(match, 0, offset));
                  }
                }
                offset += text.length;
              }
            }
            return matches;
          },
          /**
           * Prepares a single match with useful meta info:
           */
          prepMatch: function(match, matchIndex, characterOffset) {
            if (!match[0]) {
              throw new Error("findAndReplaceDOMText cannot handle zero-length matches");
            }
            match.endIndex = characterOffset + match.index + match[0].length;
            match.startIndex = characterOffset + match.index;
            match.index = matchIndex;
            return match;
          },
          /**
           * Gets aggregate text within subject node
           */
          getAggregateText: function() {
            var elementFilter = this.options.filterElements;
            var forceContext = this.options.forceContext;
            return getText(this.node);
            function getText(node) {
              if (node.nodeType === Node.TEXT_NODE) {
                return [node.data];
              }
              if (elementFilter && !elementFilter(node)) {
                return [];
              }
              var txt = [""];
              var i = 0;
              if (node = node.firstChild) do {
                if (node.nodeType === Node.TEXT_NODE) {
                  txt[i] += node.data;
                  continue;
                }
                var innerText = getText(node);
                if (forceContext && node.nodeType === Node.ELEMENT_NODE && (forceContext === true || forceContext(node))) {
                  txt[++i] = innerText;
                  txt[++i] = "";
                } else {
                  if (typeof innerText[0] === "string") {
                    txt[i] += innerText.shift();
                  }
                  if (innerText.length) {
                    txt[++i] = innerText;
                    txt[++i] = "";
                  }
                }
              } while (node = node.nextSibling);
              return txt;
            }
          },
          /**
           * Steps through the target node, looking for matches, and
           * calling replaceFn when a match is found.
           */
          processMatches: function() {
            var matches = this.matches;
            var node = this.node;
            var elementFilter = this.options.filterElements;
            var startPortion, endPortion, innerPortions = [], curNode = node, match = matches.shift(), atIndex = 0, matchIndex = 0, portionIndex = 0, doAvoidNode, nodeStack = [node];
            out: while (true) {
              if (curNode.nodeType === Node.TEXT_NODE) {
                if (!endPortion && curNode.length + atIndex >= match.endIndex) {
                  endPortion = {
                    node: curNode,
                    index: portionIndex++,
                    text: curNode.data.substring(match.startIndex - atIndex + this.options.offset, match.endIndex - atIndex),
                    // If it's the first match (atIndex==0) we should just return 0
                    indexInMatch: atIndex === 0 ? 0 : atIndex - match.startIndex,
                    indexInNode: match.startIndex - atIndex + this.options.offset,
                    endIndexInNode: match.endIndex - atIndex,
                    isEnd: true
                  };
                } else if (startPortion) {
                  innerPortions.push({
                    node: curNode,
                    index: portionIndex++,
                    text: curNode.data,
                    indexInMatch: atIndex - match.startIndex,
                    indexInNode: 0
                    // always zero for inner-portions
                  });
                }
                if (!startPortion && curNode.length + atIndex > match.startIndex) {
                  startPortion = {
                    node: curNode,
                    index: portionIndex++,
                    indexInMatch: 0,
                    indexInNode: match.startIndex - atIndex + this.options.offset,
                    endIndexInNode: match.endIndex - atIndex,
                    text: curNode.data.substring(match.startIndex - atIndex + this.options.offset, match.endIndex - atIndex)
                  };
                }
                atIndex += curNode.data.length;
              }
              doAvoidNode = curNode.nodeType === Node.ELEMENT_NODE && elementFilter && !elementFilter(curNode);
              if (startPortion && endPortion) {
                curNode = this.replaceMatch(match, startPortion, innerPortions, endPortion);
                atIndex -= endPortion.node.data.length - endPortion.endIndexInNode;
                startPortion = null;
                endPortion = null;
                innerPortions = [];
                match = matches.shift();
                portionIndex = 0;
                matchIndex++;
                if (!match) {
                  break;
                }
              } else if (!doAvoidNode && (curNode.firstChild || curNode.nextSibling)) {
                if (curNode.firstChild) {
                  nodeStack.push(curNode);
                  curNode = curNode.firstChild;
                } else {
                  curNode = curNode.nextSibling;
                }
                continue;
              }
              while (true) {
                if (curNode.nextSibling) {
                  curNode = curNode.nextSibling;
                  break;
                }
                curNode = nodeStack.pop();
                if (curNode === node) {
                  break out;
                }
              }
            }
          },
          /**
           * Reverts ... TODO
           */
          revert: function() {
            for (var l = this.reverts.length; l--; ) {
              this.reverts[l]();
            }
            this.reverts = [];
          },
          prepareReplacementString: function(string, portion, match) {
            var portionMode = this.options.portionMode;
            if (portionMode === PORTION_MODE_FIRST && portion.indexInMatch > 0) {
              return "";
            }
            string = string.replace(/\$(\d+|&|`|')/g, function($0, t) {
              var replacement;
              switch (t) {
                case "&":
                  replacement = match[0];
                  break;
                case "`":
                  replacement = match.input.substring(0, match.startIndex);
                  break;
                case "'":
                  replacement = match.input.substring(match.endIndex);
                  break;
                default:
                  replacement = match[+t] || "";
              }
              return replacement;
            });
            if (portionMode === PORTION_MODE_FIRST) {
              return string;
            }
            if (portion.isEnd) {
              return string.substring(portion.indexInMatch);
            }
            return string.substring(portion.indexInMatch, portion.indexInMatch + portion.text.length);
          },
          getPortionReplacementNode: function(portion, match) {
            var replacement = this.options.replace || "$&";
            var wrapper = this.options.wrap;
            var wrapperClass = this.options.wrapClass;
            if (wrapper && wrapper.nodeType) {
              var clone = doc.createElement("div");
              clone.innerHTML = wrapper.outerHTML || new XMLSerializer().serializeToString(wrapper);
              wrapper = clone.firstChild;
            }
            if (typeof replacement == "function") {
              replacement = replacement(portion, match);
              if (replacement && replacement.nodeType) {
                return replacement;
              }
              return doc.createTextNode(String(replacement));
            }
            var el = typeof wrapper == "string" ? doc.createElement(wrapper) : wrapper;
            if (el && wrapperClass) {
              el.className = wrapperClass;
            }
            replacement = doc.createTextNode(
              this.prepareReplacementString(
                replacement,
                portion,
                match
              )
            );
            if (!replacement.data) {
              return replacement;
            }
            if (!el) {
              return replacement;
            }
            el.appendChild(replacement);
            return el;
          },
          replaceMatch: function(match, startPortion, innerPortions, endPortion) {
            var matchStartNode = startPortion.node;
            var matchEndNode = endPortion.node;
            var precedingTextNode;
            var followingTextNode;
            if (matchStartNode === matchEndNode) {
              var node = matchStartNode;
              if (startPortion.indexInNode > 0) {
                precedingTextNode = doc.createTextNode(node.data.substring(0, startPortion.indexInNode));
                node.parentNode.insertBefore(precedingTextNode, node);
              }
              var newNode = this.getPortionReplacementNode(
                endPortion,
                match
              );
              node.parentNode.insertBefore(newNode, node);
              if (endPortion.endIndexInNode < node.length) {
                followingTextNode = doc.createTextNode(node.data.substring(endPortion.endIndexInNode));
                node.parentNode.insertBefore(followingTextNode, node);
              }
              node.parentNode.removeChild(node);
              this.reverts.push(function() {
                if (precedingTextNode === newNode.previousSibling) {
                  precedingTextNode.parentNode.removeChild(precedingTextNode);
                }
                if (followingTextNode === newNode.nextSibling) {
                  followingTextNode.parentNode.removeChild(followingTextNode);
                }
                newNode.parentNode.replaceChild(node, newNode);
              });
              return newNode;
            } else {
              precedingTextNode = doc.createTextNode(
                matchStartNode.data.substring(0, startPortion.indexInNode)
              );
              followingTextNode = doc.createTextNode(
                matchEndNode.data.substring(endPortion.endIndexInNode)
              );
              var firstNode = this.getPortionReplacementNode(
                startPortion,
                match
              );
              var innerNodes = [];
              for (var i = 0, l = innerPortions.length; i < l; ++i) {
                var portion = innerPortions[i];
                var innerNode = this.getPortionReplacementNode(
                  portion,
                  match
                );
                portion.node.parentNode.replaceChild(innerNode, portion.node);
                this.reverts.push(/* @__PURE__ */ (function(portion2, innerNode2) {
                  return function() {
                    innerNode2.parentNode.replaceChild(portion2.node, innerNode2);
                  };
                })(portion, innerNode));
                innerNodes.push(innerNode);
              }
              var lastNode = this.getPortionReplacementNode(
                endPortion,
                match
              );
              matchStartNode.parentNode.insertBefore(precedingTextNode, matchStartNode);
              matchStartNode.parentNode.insertBefore(firstNode, matchStartNode);
              matchStartNode.parentNode.removeChild(matchStartNode);
              matchEndNode.parentNode.insertBefore(lastNode, matchEndNode);
              matchEndNode.parentNode.insertBefore(followingTextNode, matchEndNode);
              matchEndNode.parentNode.removeChild(matchEndNode);
              this.reverts.push(function() {
                precedingTextNode.parentNode.removeChild(precedingTextNode);
                firstNode.parentNode.replaceChild(matchStartNode, firstNode);
                followingTextNode.parentNode.removeChild(followingTextNode);
                lastNode.parentNode.replaceChild(matchEndNode, lastNode);
              });
              return lastNode;
            }
          }
        };
        return exposed;
      });
    }
  });

  // vendor/heti/js/heti-addon.js
  var import_heti_findandreplacedomtext, hasOwn, HETI_NON_CONTIGUOUS_ELEMENTS, HETI_SKIPPED_ELEMENTS, HETI_SKIPPED_CLASS, CJK, A, N, S, ANS, REG_CJK_FULL, REG_CJK_START, REG_CJK_END, REG_CJK_FULL_WITHOUT_LOOKBEHIND, REG_CJK_END_WITHOUT_LOOKBEHIND, REG_BD_STOP, REG_BD_SEP, REG_BD_OPEN, REG_BD_CLOSE, REG_BD_START, REG_BD_END, REG_BD_HALF_OPEN, REG_BD_HALF_CLOSE, REG_BD_HALF_START, Heti, heti_addon_default;
  var init_heti_addon = __esm({
    "vendor/heti/js/heti-addon.js"() {
      import_heti_findandreplacedomtext = __toESM(require_findAndReplaceDOMText());
      hasOwn = {}.hasOwnProperty;
      HETI_NON_CONTIGUOUS_ELEMENTS = Object.assign({}, import_heti_findandreplacedomtext.default.NON_CONTIGUOUS_PROSE_ELEMENTS, {
        ins: 1,
        del: 1,
        s: 1,
        a: 1
      });
      HETI_SKIPPED_ELEMENTS = Object.assign({}, import_heti_findandreplacedomtext.default.NON_PROSE_ELEMENTS, {
        pre: 1,
        code: 1,
        sup: 1,
        sub: 1,
        "heti-spacing": 1,
        "heti-close": 1,
        "heti-adjacent": 1
      });
      HETI_SKIPPED_CLASS = "heti-skip";
      CJK = "⺀-⻿⼀-⿟぀-ゟ゠-ヺー-ヿ㄀-ㄯ㈀-㋿㐀-䶿一-鿿豈-﫿";
      A = "A-Za-z-ÿͰ-Ͽ";
      N = "0-9";
      S = "`~!@#\\$%\\^&\\*\\(\\)-_=\\+\\[\\]{}\\\\\\|;:'\",<.>\\/\\?";
      ANS = `${A}${N}${S}`;
      REG_CJK_FULL = `(?<=[${CJK}])( *[${ANS}]+(?: +[${ANS}]+)* *)(?=[${CJK}])`;
      REG_CJK_START = `([${ANS}]+(?: +[${ANS}]+)* *)(?=[${CJK}])`;
      REG_CJK_END = `(?<=[${CJK}])( *[${ANS}]+(?: +[${ANS}]+)*)`;
      REG_CJK_FULL_WITHOUT_LOOKBEHIND = `(?:[${CJK}])( *[${ANS}]+(?: +[${ANS}]+)* *)(?=[${CJK}])`;
      REG_CJK_END_WITHOUT_LOOKBEHIND = `(?:[${CJK}])( *[${ANS}]+(?: +[${ANS}]+)*)`;
      REG_BD_STOP = `。．，、：；！‼？⁇`;
      REG_BD_SEP = `·・‧`;
      REG_BD_OPEN = `「『（《〈【〖〔［｛`;
      REG_BD_CLOSE = `」』）》〉】〗〕］｝`;
      REG_BD_START = `${REG_BD_OPEN}${REG_BD_CLOSE}`;
      REG_BD_END = `${REG_BD_STOP}${REG_BD_OPEN}${REG_BD_CLOSE}`;
      REG_BD_HALF_OPEN = `“‘`;
      REG_BD_HALF_CLOSE = `”’`;
      REG_BD_HALF_START = `${REG_BD_HALF_OPEN}${REG_BD_HALF_CLOSE}`;
      Heti = class {
        constructor(rootSelector) {
          let supportLookBehind = true;
          try {
            new RegExp(`(?<=\\d)\\d`, "g").test("");
          } catch (error) {
            console.info(error.name, "该浏览器尚未实现 RegExp positive lookbehind");
            supportLookBehind = false;
          }
          this.rootSelector = rootSelector || ".heti";
          this.REG_FULL = new RegExp(
            supportLookBehind ? REG_CJK_FULL : REG_CJK_FULL_WITHOUT_LOOKBEHIND,
            "g"
          );
          this.REG_START = new RegExp(REG_CJK_START, "g");
          this.REG_END = new RegExp(
            supportLookBehind ? REG_CJK_END : REG_CJK_END_WITHOUT_LOOKBEHIND,
            "g"
          );
          this.offsetWidth = supportLookBehind ? 0 : 1;
          this.funcForceContext = function forceContext(element) {
            return hasOwn.call(HETI_NON_CONTIGUOUS_ELEMENTS, element.nodeName.toLowerCase());
          };
          this.funcFilterElements = function filterElements(element) {
            return !(element.classList && element.classList.contains(HETI_SKIPPED_CLASS) || hasOwn.call(HETI_SKIPPED_ELEMENTS, element.nodeName.toLowerCase()));
          };
        }
        spacingElements(elementList) {
          for (const rootElement of elementList) {
            this.spacingElement(rootElement);
          }
        }
        spacingElement(element) {
          const commonConfig = {
            forceContext: this.funcForceContext,
            filterElements: this.funcFilterElements
          };
          const getWrapper = function(elementName, classList, text) {
            const wrapper = document.createElement(elementName);
            wrapper.className = classList;
            wrapper.textContent = text;
            return wrapper;
          };
          const getSpacingWrapper = function(classList, portion, match) {
            const start = Math.max(0, portion.indexInMatch);
            const leadingEnd = Math.min(
              portion.text.length,
              Math.max(0, match[0].length - match[0].trimStart().length - start)
            );
            const trailingStart = Math.max(
              leadingEnd,
              Math.min(portion.text.length, match[0].trimEnd().length - start)
            );
            const wrapper = getWrapper("heti-spacing", classList, portion.text.slice(leadingEnd, trailingStart));
            if (leadingEnd > 0) {
              wrapper.prepend(getWrapper("heti-space", "", portion.text.slice(0, leadingEnd)));
            }
            if (trailingStart < portion.text.length) {
              wrapper.append(getWrapper("heti-space", "", portion.text.slice(trailingStart)));
            }
            if (portion.indexInMatch > 0) {
              wrapper.classList.remove("heti-spacing-end");
            }
            if (!portion.isEnd) {
              wrapper.classList.remove("heti-spacing-start");
            }
            return wrapper;
          };
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: this.REG_FULL,
            replace: (portion, match) => getSpacingWrapper("heti-spacing-start heti-spacing-end", portion, match),
            offset: this.offsetWidth
          }));
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: this.REG_START,
            replace: (portion, match) => getSpacingWrapper("heti-spacing-start", portion, match)
          }));
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: this.REG_END,
            replace: (portion, match) => getSpacingWrapper("heti-spacing-end", portion, match),
            offset: this.offsetWidth
          }));
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: new RegExp(
              `([${REG_BD_STOP}])(?=[${REG_BD_START}])|([${REG_BD_OPEN}])(?=[${REG_BD_OPEN}])|([${REG_BD_CLOSE}])(?=[${REG_BD_END}])`,
              "g"
            ),
            replace: (portion) => getWrapper("heti-adjacent", "heti-adjacent-half", portion.text),
            offset: this.offsetWidth
          }));
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: new RegExp(
              `([${REG_BD_SEP}])(?=[${REG_BD_OPEN}])|([${REG_BD_CLOSE}])(?=[${REG_BD_SEP}])`,
              "g"
            ),
            replace: (portion) => getWrapper("heti-adjacent", "heti-adjacent-quarter", portion.text),
            offset: this.offsetWidth
          }));
          (0, import_heti_findandreplacedomtext.default)(element, Object.assign({}, commonConfig, {
            find: new RegExp(
              `([${REG_BD_STOP}])(?=[${REG_BD_HALF_START}])|([${REG_BD_HALF_OPEN}])(?=[${REG_BD_OPEN}])`,
              "g"
            ),
            replace: (portion) => getWrapper("heti-adjacent", "heti-adjacent-quarter", portion.text),
            offset: this.offsetWidth
          }));
        }
        autoSpacing() {
          const callback = () => {
            const rootList = document.querySelectorAll(this.rootSelector);
            for (const rootElement of rootList) {
              this.spacingElement(rootElement);
            }
          };
          if (document.readyState === "complete") {
            setTimeout(callback);
          } else {
            document.addEventListener("DOMContentLoaded", callback);
          }
        }
      };
      heti_addon_default = Heti;
    }
  });

  // vendor/heti/js/heti-entry.js
  var require_heti_entry = __commonJS({
    "vendor/heti/js/heti-entry.js"() {
      init_heti_addon();
      globalThis.Heti = heti_addon_default;
    }
  });
  require_heti_entry();
})();
/*! Bundled license information:

heti-findandreplacedomtext/src/findAndReplaceDOMText.js:
  (**
   * findAndReplaceDOMText v 0.4.6
   * @author James Padolsey http://james.padolsey.com
   * @license http://unlicense.org/UNLICENSE
   *
   * Matches the text of a DOM node against a regular expression
   * and replaces each match (or node-separated portions of the match)
   * in the specified element.
   *)
*/
