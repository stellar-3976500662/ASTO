/**
 * Copyright (C) 2021 Thomas Weber
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as
 * published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import './import-first';

import React from 'react';
import {IconProvider} from '@icon-park/react/es/runtime';

import {ASTO_ICON_CONFIGS} from '../lib/asto-glyph.jsx';
import Interface from './render-interface.jsx';
import render from './app-target';

render(<IconProvider value={ASTO_ICON_CONFIGS}><Interface
    isPlayerOnly
    isFullScreen
/></IconProvider>);
