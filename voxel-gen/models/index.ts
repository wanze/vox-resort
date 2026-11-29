// Registry order is the showcase layout order: props, small structures, buildings.

import type { VoxelModelSource } from '../voxelgen.ts';
import bakery from './bakery.ts';
import basketball_court from './basketball-court.ts';
import beach_club from './beach-club.ts';
import beach_shower from './beach-shower.ts';
import bench from './bench.ts';
import blossom from './blossom.ts';
import boardwalk from './boardwalk.ts';
import boardwalk_railing from './boardwalk-railing.ts';
import boardwalk_ramp_foot from './boardwalk-ramp-foot.ts';
import boardwalk_ramp_foot_railing_left from './boardwalk-ramp-foot-railing-left.ts';
import boardwalk_ramp_foot_railing_right from './boardwalk-ramp-foot-railing-right.ts';
import boardwalk_ramp_head from './boardwalk-ramp-head.ts';
import boardwalk_ramp_head_railing_left from './boardwalk-ramp-head-railing-left.ts';
import boardwalk_ramp_head_railing_right from './boardwalk-ramp-head-railing-right.ts';
import boardwalk_stair_railing_left from './boardwalk-stair-railing-left.ts';
import boardwalk_stair_railing_right from './boardwalk-stair-railing-right.ts';
import boardwalk_stairs from './boardwalk-stairs.ts';
import bridge from './bridge.ts';
import bridge_ramp from './bridge-ramp.ts';
import cart_stand from './cart-stand.ts';
import bridge_ramp_railing_left from './bridge-ramp-railing-left.ts';
import bridge_ramp_railing_right from './bridge-ramp-railing-right.ts';
import bridge_railing from './bridge-railing.ts';
import bungalow from './bungalow.ts';
import changing_cabins from './changing-cabins.ts';
import massage_tent from './massage-tent.ts';
import coffee_shop from './coffee-shop.ts';
import cottage from './cottage.ts';
import cypress from './cypress.ts';
import entrance from './entrance.ts';
import first_aid from './first-aid.ts';
import flowerbed from './flowerbed.ts';
import fountain from './fountain.ts';
import misting_pavilion from './misting-pavilion.ts';
import game_hall from './game-hall.ts';
import gym_pavilion from './gym-pavilion.ts';
import hotel from './hotel.ts';
import house from './house.ts';
import icecream from './icecream.ts';
import jetty from './jetty.ts';
import kerb from './kerb.ts';
import kerb_post from './kerb-post.ts';
import kids_club from './kids-club.ts';
import lifeguard_tower from './lifeguard-tower.ts';
import litter_bin from './litter-bin.ts';
import minigolf from './minigolf.ts';
import night_club from './night-club.ts';
import oak from './oak.ts';
import olive from './olive.ts';
import open_air_stage from './open-air-stage.ts';
import palm from './palm.ts';
import path from './path.ts';
import pedalo_rental from './pedalo-rental.ts';
import water_sports from './water-sports.ts';
import pier_railing from './pier-railing.ts';
import picnic_table from './picnic-table.ts';
import pine from './pine.ts';
import playground from './playground.ts';
import poolside_bar from './poolside-bar.ts';
import railing from './railing.ts';
import ramp_foot from './ramp-foot.ts';
import ramp_foot_railing_left from './ramp-foot-railing-left.ts';
import ramp_foot_railing_right from './ramp-foot-railing-right.ts';
import ramp_head from './ramp-head.ts';
import ramp_head_railing_left from './ramp-head-railing-left.ts';
import ramp_head_railing_right from './ramp-head-railing-right.ts';
import reception from './reception.ts';
import resort_bar from './resort-bar.ts';
import restaurant from './restaurant.ts';
import restrooms from './restrooms.ts';
import sign_post from './sign-post.ts';
import snack_bar from './snack-bar.ts';
import spa_pavilion from './spa-pavilion.ts';
import staff_house from './staff-house.ts';
import stair_railing_left from './stair-railing-left.ts';
import stair_railing_right from './stair-railing-right.ts';
import staircase from './staircase.ts';
import stairs from './stairs.ts';
import statue from './statue.ts';
import street_lamp from './street-lamp.ts';
import shade_sail from './shade-sail.ts';
import sun_lounger from './sun-lounger.ts';
import supermarket from './supermarket.ts';
import swimming_pool from './swimming-pool.ts';
import tennis_court from './tennis-court.ts';
import tikitorch from './tikitorch.ts';
import villa from './villa.ts';
import volleyball from './volleyball.ts';
import fire_pit from './fire-pit.ts';
import waterpark from './waterpark.ts';
import willow from './willow.ts';
import { MOSAIC_MODELS } from '../mosaics/index.ts';
import { RUN_MODELS } from '../runs/index.ts';

export const MODEL_SOURCES: readonly VoxelModelSource[] = [
  path,
  boardwalk,
  jetty,
  bridge,
  bridge_ramp,
  stairs,
  boardwalk_stairs,
  staircase,
  ...MOSAIC_MODELS,
  ramp_foot,
  ramp_head,
  boardwalk_ramp_foot,
  boardwalk_ramp_head,
  railing,
  boardwalk_railing,
  kerb,
  kerb_post,
  pier_railing,
  stair_railing_left,
  stair_railing_right,
  boardwalk_stair_railing_left,
  boardwalk_stair_railing_right,
  ramp_foot_railing_left,
  ramp_foot_railing_right,
  ramp_head_railing_left,
  ramp_head_railing_right,
  boardwalk_ramp_foot_railing_left,
  boardwalk_ramp_foot_railing_right,
  boardwalk_ramp_head_railing_left,
  boardwalk_ramp_head_railing_right,
  bridge_railing,
  bridge_ramp_railing_left,
  bridge_ramp_railing_right,
  ...RUN_MODELS,
  street_lamp,
  litter_bin,
  sign_post,
  cart_stand,
  flowerbed,
  palm,
  pine,
  cypress,
  olive,
  oak,
  blossom,
  willow,
  statue,
  sun_lounger,
  shade_sail,
  bench,
  picnic_table,
  tikitorch,
  icecream,
  entrance,
  fountain,
  misting_pavilion,
  snack_bar,
  restrooms,
  changing_cabins,
  massage_tent,
  beach_shower,
  first_aid,
  staff_house,
  bakery,
  lifeguard_tower,
  coffee_shop,
  poolside_bar,
  resort_bar,
  spa_pavilion,
  playground,
  kids_club,
  pedalo_rental,
  water_sports,
  bungalow,
  house,
  cottage,
  villa,
  hotel,
  supermarket,
  reception,
  gym_pavilion,
  game_hall,
  restaurant,
  beach_club,
  night_club,
  open_air_stage,
  swimming_pool,
  tennis_court,
  basketball_court,
  volleyball,
  fire_pit,
  minigolf,
];

// Drafts compile and are tested but stay out of the catalogue; waterpark does not fit the resort yet.
export const DRAFT_SOURCES: readonly VoxelModelSource[] = [waterpark];
