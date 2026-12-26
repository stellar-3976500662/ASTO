import Blockly from './blockly_namespace.js';

Blockly.IntersectionObserver = function(workspace) {
  this.workspace = workspace;
  // ASTO: Set replaces array indexOf/filter so adding thousands of top-level
  // blocks during project load is O(1) each instead of O(N^2).
  this.observing = new Set();
  this.intersectionCheckQueued = false;
  this.checkForIntersections = this.checkForIntersections.bind(this);
};

Blockly.IntersectionObserver.prototype.observe = function(block) {
  this.observing.add(block);
};

Blockly.IntersectionObserver.prototype.unobserve = function(block) {
  this.observing.delete(block);
};

Blockly.IntersectionObserver.prototype.dispose = function() {
  this.observing.clear();
  this.workspace = null;
};

Blockly.IntersectionObserver.prototype.queueIntersectionCheck = function() {
  if (this.intersectionCheckQueued || !this.observing.size) {
    return;
  }
  this.intersectionCheckQueued = true;
  // ASTO: coalesce scroll/zoom bursts into one rAF pass instead of running
  // an O(N) scan on every microtask.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(this.checkForIntersections);
  } else {
    setTimeout(this.checkForIntersections, 16);
  }
};

Blockly.IntersectionObserver.prototype.checkForIntersections = function() {
  this.intersectionCheckQueued = false;

  if (!this.workspace || !this.observing.size) {
    return;
  }

  var workspace = this.workspace;
  var workspaceScale = workspace.scale;
  var RTL = workspace.RTL;
  var workspaceHeight = workspace.getParentSvg().height.baseVal.value;
  var workspaceWidth = workspace.getParentSvg().width.baseVal.value;
  if (workspace.isDragSurfaceActive_) {
    var canvasPos = Blockly.utils.getRelativeXY(workspace.workspaceDragSurface_.SVG_);
  } else {
    var canvasPos = Blockly.utils.getRelativeXY(workspace.getCanvas());
  }

  // Allow blocks to go slightly offscreen so that effects such as glow do not get cut off.
  var margin = 12 * workspaceScale;

  this.observing.forEach(function (block) {
    var blockPos = block.getRelativeToSurfaceXY();
    var blockSize = null;
    if (RTL) {
      blockSize = block.getHeightWidth();
      blockPos.x -= blockSize.width;
      blockSize.width *= workspaceScale;
      blockSize.height *= workspaceScale;
    }
    blockPos.x *= workspaceScale;
    blockPos.y *= workspaceScale;

    var visible = true;
    if (canvasPos.y + blockPos.y - margin > workspaceHeight) {
      visible = false;
    } else if (canvasPos.x + blockPos.x - margin > workspaceWidth) {
      visible = false;
    } else {
      if (!blockSize) {
        blockSize = block.getHeightWidth();
        blockSize.width *= workspaceScale;
        blockSize.height *= workspaceScale;
      }
      if (canvasPos.x + blockPos.x + blockSize.width + margin < 0) {
        visible = false;
      } else if (canvasPos.y + blockPos.y + blockSize.height + margin < 0) {
        visible = false;
      }
    }

    block.setIntersects(visible);
  });
};
